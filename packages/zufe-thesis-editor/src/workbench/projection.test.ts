import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { AllSelection, EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { history, undo } from '@tiptap/pm/history';
import { buildExtensions } from '../editor';
import { editorBlocks } from '../blockhandle';
import { createBlockIdentityPlugin } from './extensions';
import { planProjection, type ProjectionLayout } from './projection';

const schema = getSchema(buildExtensions([], true));
const paragraph = (id: string, text = id) => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : null);
const section = (id: string, blocks: ReturnType<typeof paragraph>[]) => schema.nodes.thesisSection.create({ id, kind: 'body' }, blocks);
const stateOf = (sections = [section('s1', [paragraph('a', '正文文字'), paragraph('b', '下一段')])]) =>
  EditorState.create({ doc: schema.nodes.doc.create({}, sections), plugins: [history(), createBlockIdentityPlugin()] });
const layout: ProjectionLayout = { revision: 4, pageCount: 2, anchors: [
  { id: 'a', page: 1, x: 70, y: 120 }, { id: 'b', page: 2, x: 70, y: 130 },
] };
const plan = (state: EditorState, options: Partial<Parameters<typeof planProjection>[0]> = {}) =>
  planProjection({ state, activeBlockId: 'a', revision: 4, layout, composing: false, ...options });

describe('safe block projection decisions', () => {
  it('keeps typing in the current block visible while its layout is stale', () => {
    const state = stateOf();
    expect(plan(state, { revision: 5 }).kind).toBe('keep');
    expect(plan(state, { activeBlockId: null }).kind).toBe('inactive');
  });
  it('exposes a new paragraph after Enter without resetting its selection or undo history', () => {
    let state = stateOf();
    const original = state.doc;
    state = state.applyTransaction(state.tr.setSelection(TextSelection.create(state.doc, 4)).split(4)).state;
    const selection = state.selection;
    const before = state.toJSON();
    expect(plan(state, { revision: 5 })).toEqual({ kind: 'continuous', reason: 'stale-layout' });
    expect(state.selection).toBe(selection);
    expect(state.toJSON()).toEqual(before);
    expect(undo(state, tr => { state = state.applyTransaction(tr).state; })).toBe(true);
    expect(state.doc.eq(original)).toBe(true);
  });
  it('follows a caret into an already mapped block without moving it to the block start', () => {
    let state = stateOf();
    const second = editorBlocks(state.doc)[1];
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, second.pos + 2)));
    const caret = state.selection.from;
    const result = plan(state);
    expect(result.kind).toBe('project');
    if (result.kind === 'project') {
      expect(result.block).toMatchObject({ id: 'b', sectionId: 's1', pos: second.pos });
      expect(result.anchor.page).toBe(2);
    }
    expect(state.selection.from).toBe(caret);
  });
  it('shows the continuous document for cross-block and select-all ranges', () => {
    let state = stateOf();
    const second = editorBlocks(state.doc)[1];
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3, second.pos + 2)));
    expect(plan(state)).toEqual({ kind: 'continuous', reason: 'selection-outside-block' });
    state = state.apply(state.tr.setSelection(new AllSelection(state.doc)));
    expect(plan(state).kind).toBe('continuous');
  });
  it('keeps nested list and multi-cell table selections inside their containing content block', () => {
    const list = schema.nodes.bulletList.create({ id: 'list' }, [schema.nodes.listItem.create(null, paragraph('nested'))]);
    let state = stateOf([section('s', [list])]);
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 4)));
    expect(plan(state, { activeBlockId: 'list' }).kind).toBe('keep');
    const cell = (id: string) => schema.nodes.tableCell.create({ id }, paragraph(`p-${id}`));
    const table = schema.nodes.table.create({ id: 'table' }, [schema.nodes.tableRow.create(null, [cell('c1'), cell('c2')])]);
    state = stateOf([section('s', [table])]);
    const cells: number[] = [];
    state.doc.descendants((node, pos) => { if (node.type.name === 'tableCell') cells.push(pos); });
    state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cells[0], cells[1])));
    expect(plan(state, { activeBlockId: 'table' }).kind).toBe('keep');
  });
  it('handles selected object atoms as a single content block', () => {
    const image = schema.nodes.image.create({ id: 'image', src: 'data:image/png;base64,AA==' });
    let state = stateOf([section('s', [image])]);
    state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 1)));
    expect(plan(state, { activeBlockId: 'image' }).kind).toBe('keep');
  });
  it('defers all projection changes during IME and recalculates after composition ends', () => {
    let state = stateOf();
    const second = editorBlocks(state.doc)[1];
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, second.pos + 1)));
    expect(plan(state, { composing: true, revision: 5, relocate: true })).toEqual({ kind: 'defer' });
    expect(plan(state, { composing: false, revision: 5, relocate: true }).kind).toBe('continuous');
  });
  it('requires a current, valid anchor when pages have been rebuilt', () => {
    const state = stateOf();
    expect(plan(state, { relocate: true }).kind).toBe('project');
    expect(plan(state, { relocate: true, revision: 5 })).toEqual({ kind: 'continuous', reason: 'stale-layout' });
    expect(plan(state, { relocate: true, layout: { ...layout, anchors: [] } })).toEqual({ kind: 'continuous', reason: 'missing-anchor' });
    expect(plan(state, { relocate: true, layout: { ...layout, anchors: [{ id: 'a', page: 0, x: 70, y: 120 }] } })).toEqual({ kind: 'continuous', reason: 'invalid-anchor' });
    expect(plan(state, { relocate: true, layout: { ...layout, anchors: [{ id: 'a', page: 3, x: 70, y: 120 }] } }).kind).toBe('continuous');
  });
  it('finds the selected block in another section and does not reuse a removed block anchor', () => {
    let state = stateOf([section('s1', [paragraph('a')]), section('s2', [paragraph('b')])]);
    const second = editorBlocks(state.doc)[1];
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, second.pos + 1)));
    expect(plan(state)).toMatchObject({ kind: 'project', block: { sectionId: 's2' } });
    expect(plan(state, { layout: { ...layout, anchors: [layout.anchors[0]] } })).toEqual({ kind: 'continuous', reason: 'missing-anchor' });
  });
});
