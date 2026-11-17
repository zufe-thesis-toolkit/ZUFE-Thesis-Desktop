import { describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { Fragment, Slice } from '@tiptap/pm/model';
import { history, undo } from '@tiptap/pm/history';
import { buildExtensions } from '../editor';
import { createBlockIdentityPlugin, remapClipboard } from './extensions';
import { referenceDisplay } from './reference-display';
import { shouldOpenReference } from './reference-trigger';
import type { Compilation } from './native';

const schema = getSchema(buildExtensions([], true));
const paragraph = (id: string, target?: string) => schema.nodes.paragraph.create({id}, target ? schema.nodes.reference.create({ target, id: `ref-${id}` }) : schema.text('正文'));
const section = (id: string, nodes = [paragraph('p1')]) => schema.nodes.thesisSection.create({id,kind:'body'}, nodes);
const makeDoc = () => schema.nodes.doc.create({info:{title:'题目'},bibliography:[]},section('section1'));

describe('shared thesis editor state', () => {
  it('keeps metadata and bibliography in the schema and global undo history', () => {
    let state = EditorState.create({ schema, doc:makeDoc(), plugins:[history(),createBlockIdentityPlugin()] });
    const dispatch = (tr: typeof state.tr) => { state=state.applyTransaction(tr).state; };
    dispatch(state.tr.setDocAttribute('info',{title:'新题目'}).setDocAttribute('bibliography',[{id:'b1',key:'test'}]));
    expect(state.doc.attrs.info.title).toBe('新题目');
    expect(state.doc.attrs.bibliography).toHaveLength(1);
    expect(undo(state,dispatch)).toBe(true);
    expect(state.doc.attrs.info.title).toBe('题目');
    expect(state.doc.attrs.bibliography).toEqual([]);
  });
  it('remaps pasted identities before insertion, preserving the original reference target', () => {
    const doc=schema.nodes.doc.create({},section('s',[paragraph('target'),paragraph('use','target')]));
    const copied=remapClipboard(new Slice(Fragment.fromArray([paragraph('target'),paragraph('use','target')]),0,0),doc);
    const target=copied.content.firstChild!;
    expect(target.attrs.id).not.toBe('target');
    expect(copied.content.lastChild!.firstChild!.attrs.target).toBe(target.attrs.id);
    expect(doc.firstChild!.firstChild!.attrs.id).toBe('target');
  });
  it('preserves cut targets and does not redirect references outside a copied selection', () => {
    const cut=remapClipboard(new Slice(Fragment.from(paragraph('cut')),0,0),makeDoc());
    expect(cut.content.firstChild!.attrs.id).toBe('cut');
    const copied=remapClipboard(new Slice(Fragment.from(paragraph('p1','outside')),0,0),makeDoc());
    expect(copied.content.firstChild!.attrs.id).not.toBe('p1');
    expect(copied.content.firstChild!.firstChild!.attrs.target).toBe('outside');
  });
  it('assigns identities to new cells and references, and undo returns the original valid state', () => {
    let state=EditorState.create({schema,doc:makeDoc(),plugins:[history(),createBlockIdentityPlugin()]});
    const node=schema.nodes.paragraph.create(null,schema.nodes.reference.create({target:'p1'}));
    state=state.applyTransaction(state.tr.insert(1,node)).state;
    const added=state.doc.firstChild!.firstChild!;
    expect(added.attrs.id).toBeTruthy();expect(added.firstChild!.attrs.id).toBeTruthy();
    undo(state,tr=>{state=state.applyTransaction(tr).state;});
    expect(state.doc.eq(makeDoc())).toBe(true);
  });
  it('preserves table cell alignment through editor JSON',()=>{
    const librarySchema = getSchema(buildExtensions([], false));
    const paragraph = (text: string) => librarySchema.nodes.paragraph.create(null, librarySchema.text(text));
    const cell=librarySchema.nodes.tableCell.create({align:'right'},paragraph('cell'));
    expect(librarySchema.nodeFromJSON(cell.toJSON()).attrs.align).toBe('right');
    expect(librarySchema.nodes.tableHeader.create(null,paragraph('header')).attrs.align).toBe('left');
  });
});

describe('reference keyboard trigger',()=>{
  function atEnd(text:string,type='paragraph',inlineCode=false){
    const marks=inlineCode?[schema.marks.code.create()]:[];
    const block=schema.nodes[type].create(null,text?schema.text(text,marks):undefined);
    const doc=schema.nodes.doc.create({},section('s',[block]));
    return EditorState.create({doc,selection:TextSelection.create(doc,2+text.length)});
  }
  it('opens only at the beginning or after whitespace',()=>{
    for(const text of ['','正文 ','正文\u3000']){const state=atEnd(text);expect(shouldOpenReference(state,state.selection.from,'@',false)).toBe(true);}
    for(const text of ['name','中文','mail@example']){const state=atEnd(text);expect(shouldOpenReference(state,state.selection.from,'@',false)).toBe(false);}
  });
  it('keeps code and composition input literal',()=>{
    for(const state of [atEnd('','codeListing'),atEnd('print ','codeListing'),atEnd('code ','paragraph',true)])expect(shouldOpenReference(state,state.selection.from,'@',false)).toBe(false);
    const state=atEnd('');
    expect(shouldOpenReference(state,state.selection.from,'@',true)).toBe(false);
    expect(shouldOpenReference(state,state.selection.from,'＠',false)).toBe(false);
    expect(shouldOpenReference(state,state.selection.from,'@name',false)).toBe(false);
    expect(shouldOpenReference(state.apply(state.tr.setStoredMarks([schema.marks.code.create()])),state.selection.from,'@',false)).toBe(false);
  });
});

describe('reference badges',()=>{
  const target={id:'f1',label:'fig:f1',kind:'image' as const,title:'实验结果',available:true};
  const compiled:Compilation={revision:4,pages:[],diagnostics:[],mappings:[],compilerVersion:'test',compatibility:true,references:[{label:'fig:f1',number:'2.3'}],citations:[{key:'test2026',numbers:['2','2']}]};
  it('uses compiler numbers only for the current revision',()=>{
    expect(referenceDisplay(target,compiled,4)).toEqual({text:'图 2.3',broken:false,pending:false});
    expect(referenceDisplay(target,compiled,5)).toEqual({text:'图：实验结果',broken:false,pending:true});
  });
  it('renders missing and disabled targets as unresolved without recycled numbering',()=>{
    expect(referenceDisplay(undefined,compiled,4).broken).toBe(true);
    expect(referenceDisplay({...target,available:false},compiled,4).text).toContain('未包含');
    expect(referenceDisplay({id:'bib1',label:'test2026',title:'文献',kind:'bibliography',available:true},compiled,4).text).toBe('[2]');
  });
});
