import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { buildExtensions } from '../editor';
import { deleteEditorBlock, duplicateEditorBlock, editorBlocks, moveEditorBlock } from '../blockhandle';
import { createBlockIdentityPlugin } from './extensions';

const schema = getSchema(buildExtensions([], true));
const paragraph = (id: string, target?: string) => schema.nodes.paragraph.create({ id }, target ? schema.nodes.reference.create({ id: `ref-${id}`, target }) : schema.text(id));
const section = (id: string, blocks: ReturnType<typeof paragraph>[]) => schema.nodes.thesisSection.create({ id, kind: 'body', title: id }, blocks);
const stateOf = (sections: ReturnType<typeof section>[]) => EditorState.create({ schema, doc: schema.nodes.doc.create({ info: { title: '保留论文信息' } }, sections), plugins: [history(), createBlockIdentityPlugin()] });

describe('thesis block handle transactions', () => {
  it('finds article children rather than treating sections as movable blocks', () => {
    const state = stateOf([section('s1', [paragraph('a'), paragraph('b')]), section('s2', [paragraph('c')])]);
    const blocks = editorBlocks(state.doc);
    expect(blocks.map(block => block.node.attrs.id)).toEqual(['a', 'b', 'c']);
    expect(blocks.map(block => block.index)).toEqual([0, 1, 0]);
    expect(blocks[0].pos).toBe(1);
    expect(blocks[2].parentPos).toBe(state.doc.firstChild!.nodeSize);
  });
  it('moves a referenced block across sections without changing its identity or metadata', () => {
    let state = stateOf([section('s1', [paragraph('target')]), section('s2', [paragraph('use', 'target')])]);
    const original = state.doc;
    const [source, destination] = editorBlocks(state.doc);
    state = state.applyTransaction(moveEditorBlock(state, source.pos, destination.pos + destination.node.nodeSize)!).state;
    expect(state.doc.firstChild!.attrs.id).toBe('s1');
    expect(state.doc.firstChild!.firstChild!.type.name).toBe('paragraph');
    expect(state.doc.firstChild!.firstChild!.textContent).toBe('');
    expect(state.doc.lastChild!.lastChild!.attrs.id).toBe('target');
    expect(state.doc.lastChild!.firstChild!.firstChild!.attrs.target).toBe('target');
    expect(state.doc.attrs.info.title).toBe('保留论文信息');
    state.doc.check();
    expect(undo(state, tr => { state = state.applyTransaction(tr).state; })).toBe(true);
    expect(state.doc.eq(original)).toBe(true);
  });
  it('reorders siblings in both directions, and ignores the existing slot', () => {
    let state = stateOf([section('s', [paragraph('a'), paragraph('b'), paragraph('c')])]);
    let [first, , last] = editorBlocks(state.doc);
    expect(moveEditorBlock(state, first.pos, first.pos + first.node.nodeSize)).toBeNull();
    state = state.applyTransaction(moveEditorBlock(state, first.pos, last.pos + last.node.nodeSize)!).state;
    expect(editorBlocks(state.doc).map(block => block.node.attrs.id)).toEqual(['b', 'c', 'a']);
    [first, , last] = editorBlocks(state.doc);
    state = state.applyTransaction(moveEditorBlock(state, last.pos, first.pos)!).state;
    expect(editorBlocks(state.doc).map(block => block.node.attrs.id)).toEqual(['a', 'b', 'c']);
  });
  it('duplicates IDs and internal references together while leaving external references intact', () => {
    const group = schema.nodes.blockquote.create({ id: 'group' }, [paragraph('target'), paragraph('inside', 'target'), paragraph('outside', 'external')]);
    let state = stateOf([section('s', [group])]);
    state = state.applyTransaction(duplicateEditorBlock(state, 1)!).state;
    const original = state.doc.firstChild!.firstChild!, copy = state.doc.firstChild!.lastChild!;
    expect(original.attrs.id).toBe('group');
    expect(copy.attrs.id).not.toBe('group');
    expect(copy.child(1).firstChild!.attrs.target).toBe(copy.firstChild!.attrs.id);
    expect(copy.child(2).firstChild!.attrs.target).toBe('external');
    state.doc.check();
  });
  it('deletes the last block without deleting its section or another section', () => {
    let state = stateOf([section('s1', [paragraph('remove')]), section('s2', [paragraph('keep')])]);
    state = state.applyTransaction(deleteEditorBlock(state, 1)!).state;
    expect(state.doc.childCount).toBe(2);
    expect(state.doc.firstChild!.attrs.id).toBe('s1');
    expect(state.doc.firstChild!.textContent).toBe('');
    expect(state.doc.lastChild!.firstChild!.attrs.id).toBe('keep');
    state.doc.check();
  });
});
