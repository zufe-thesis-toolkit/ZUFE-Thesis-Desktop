import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';

/** Clipboard duplication is resolved before insertion, so a paste before the
 * original never steals the original target's identity. A cut target absent
 * from the current document keeps its identity when pasted back. */
export function remapClipboard(slice: Slice, doc: PMNode): Slice {
  const existing = new Set<string>();
  doc.descendants(node => { if (node.attrs.id) existing.add(String(node.attrs.id)); });
  const replacements = new Map<string, string>();
  slice.content.descendants(node => {
    if (typeof node.attrs.id === 'string' && existing.has(node.attrs.id)) replacements.set(node.attrs.id, crypto.randomUUID());
  });
  function copy(node: PMNode): PMNode {
    if (node.isText) return node;
    const attrs = { ...node.attrs };
    if (typeof attrs.id === 'string') attrs.id = replacements.get(attrs.id) ?? attrs.id;
    if (node.type.name === 'reference' && typeof attrs.target === 'string') attrs.target = replacements.get(attrs.target) ?? attrs.target;
    const children: PMNode[] = []; node.forEach(child => children.push(copy(child)));
    return node.type.create(attrs, Fragment.fromArray(children), node.marks);
  }
  const children: PMNode[] = []; slice.content.forEach(node => children.push(copy(node)));
  return new Slice(Fragment.fromArray(children), slice.openStart, slice.openEnd);
}

export function createBlockIdentityPlugin(): Plugin {
  return new Plugin({
    props: { transformPasted: (slice, view) => remapClipboard(slice, view.state.doc) },
    appendTransaction(transactions, _old, state) {
      if (!transactions.some(t => t.docChanged)) return null;
      const seen = new Set<string>(); const tr = state.tr;
      state.doc.descendants((node, pos) => {
        if (!Object.hasOwn(node.attrs, 'id')) return;
        let id = node.attrs.id as string;
        if (!id || !/^[a-zA-Z0-9_-]+$/.test(id) || seen.has(id)) { id = crypto.randomUUID(); tr.setNodeMarkup(pos, undefined, { ...node.attrs, id }); }
        seen.add(id);
      });
      return tr.docChanged ? tr : null;
    },
  });
}

export const ThesisDocument = Node.create({
  name: 'doc', topNode: true, content: 'thesisSection+',
  addAttributes: () => ({ info: { default: {} }, bibliography: { default: [] }, resources: { default: [] }, assets: { default: {} } }),
});
export const ThesisSection = Node.create({
  name: 'thesisSection', content: 'block+', defining: true, isolating: true,
  addAttributes: () => ({ id: { default: null }, kind: { default: 'body' }, title: { default: '' }, enabled: { default: true } }),
  parseHTML: () => [{ tag: 'section[data-thesis-section]' }],
  renderHTML: ({ HTMLAttributes }) => ['section', mergeAttributes(HTMLAttributes, { 'data-thesis-section': '' }), 0],
});
export const BlockIdentity = Extension.create({
  name: 'blockIdentity',
  addGlobalAttributes: () => [{ types: ['resourceBlock', 'paragraph', 'heading', 'image', 'table', 'tableCell', 'tableHeader', 'mathBlock', 'mathInline', 'reference', 'footnote', 'codeListing', 'bulletList', 'orderedList', 'blockquote', 'pageBreak'], attributes: {
    id: { default: null, renderHTML: attrs => ({ 'data-block-id': attrs.id }) },
    note: { default: '' }, caption: { default: '' }, label: { default: null }, headerRows: { default: 1 },
  } }, { types: ['tableCell', 'tableHeader'], attributes: {
    align: {
      default: 'left',
      parseHTML: element => ['left', 'center', 'right'].includes(element.style.textAlign) ? element.style.textAlign : 'left',
      renderHTML: attrs => ({ style: `text-align: ${['left', 'center', 'right'].includes(attrs.align) ? attrs.align : 'left'}` }),
    },
  } }],
  addProseMirrorPlugins() { return [createBlockIdentityPlugin()]; },
});


/** Article content stores a placement, never an editable copy of library data. */
export const ResourceBlock = Node.create({
  name: 'resourceBlock', group: 'block', atom: true, selectable: true, draggable: true,
  addAttributes: () => ({ resourceId: { default: '', parseHTML: element => element.getAttribute('data-resource-id') ?? '' } }),
  parseHTML: () => [{ tag: 'div[data-resource-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-resource-id': HTMLAttributes.resourceId, contenteditable: 'false' }), '资源'],
});
