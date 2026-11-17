import { Extension } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';

const order = ['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements'];
const fixedKinds = new Set(['abstract-cn', 'abstract-en', 'conclusion', 'acknowledgements']);
export const SECTION_STRUCTURE_MESSAGE = '摘要、结论和致谢的位置由学校模板固定。请在一个章节内编辑内容；不需要的部分可在左侧取消包含。';

function fixedSections(doc: PMNode) {
  const sections: { id: unknown; kind: unknown; title: unknown }[] = [];
  doc.forEach(node => {
    if (fixedKinds.has(String(node.attrs.kind))) sections.push({ id: node.attrs.id, kind: node.attrs.kind, title: node.attrs.title });
  });
  return sections;
}

/** Protect the document schema at the transaction boundary, including native
 * selection replacement, paste, drag/drop and undo. Content and enabled remain
 * editable; template-owned wrappers cannot be silently removed or recast. */
export function preservesSectionStructure(before: PMNode, after: PMNode): boolean {
  if (JSON.stringify(fixedSections(before)) !== JSON.stringify(fixedSections(after))) return false;
  let previous = -1;
  let valid = true;
  after.forEach(node => {
    const rank = order.indexOf(String(node.attrs.kind));
    if (node.type.name !== 'thesisSection' || rank < 0 || rank < previous) valid = false;
    previous = rank;
  });
  return valid;
}

export function createSectionStructurePlugin(onReject?: (message: string) => void): Plugin {
  let previousResources: unknown;
  let resources = new Set<string>();
  let checked = new WeakMap<PMNode, boolean>();
  function validResources(node: PMNode): boolean {
    const cached = checked.get(node);
    if (cached !== undefined) return cached;
    let valid = node.type.name !== 'resourceBlock' || resources.has(String(node.attrs.resourceId));
    node.forEach(child => { if (valid && !validResources(child)) valid = false; });
    checked.set(node, valid);
    return valid;
  }
  return new Plugin({
    filterTransaction(transaction, state) {
      if (!transaction.docChanged) return true;
      if (!preservesSectionStructure(state.doc, transaction.doc)) { onReject?.(SECTION_STRUCTURE_MESSAGE); return false; }
      if (transaction.doc.attrs.resources !== previousResources) {
        previousResources = transaction.doc.attrs.resources;
        resources = new Set((previousResources as { id: string }[] ?? []).map(resource => resource.id));
        checked = new WeakMap();
      }
      // ProseMirror nodes are immutable. Ordinary typing only rechecks changed
      // branches, keeping library integrity checks out of the whole-paper path.
      const valid = validResources(transaction.doc);
      if (!valid) onReject?.('该资源不在当前论文的资源库中，请先导入资源库');
      return valid;
    },
  });
}

export const SectionStructure = Extension.create<{ onReject?: (message: string) => void }>({
  name: 'sectionStructure',
  priority: 1000,
  addOptions: () => ({}),
  addProseMirrorPlugins() { return [createSectionStructurePlugin(this.options.onReject)]; },
  addKeyboardShortcuts() {
    return {
      // A thesis section is the writing scope. Repeated Cmd/Ctrl+A never expands
      // the selection to template-owned wrappers, so typing replaces only text.
      'Mod-a': () => {
        const { state, view } = this.editor;
        const point = state.selection.$head;
        if (point.depth < 1 || point.node(1).type.name !== 'thesisSection') return false;
        view.dispatch(state.tr.setSelection(TextSelection.between(state.doc.resolve(point.start(1)), state.doc.resolve(point.end(1)))));
        return true;
      },
    };
  },
});
