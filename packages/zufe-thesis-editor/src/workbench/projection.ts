import { NodeSelection, type EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { editorBlocks } from '../blockhandle';

/** Coordinates stay in compiler units; the page renderer owns their scaling. */
export interface ProjectionAnchor {
  id: string;
  page: number;
  x: number;
  y: number;
  width?: number;
  edge?: string;
}
export interface ProjectionLayout {
  revision: number;
  pageCount: number;
  anchors: readonly ProjectionAnchor[];
}
export interface ProjectionBlock {
  id: string;
  pos: number;
  sectionId: string | null;
  sectionPos: number | null;
  node: PMNode;
}
export type ProjectionPlan =
  | { kind: 'inactive' }
  | { kind: 'defer' }
  | { kind: 'keep'; block: ProjectionBlock }
  | { kind: 'project'; block: ProjectionBlock; anchor: ProjectionAnchor }
  | { kind: 'continuous'; reason: 'selection-outside-block' | 'missing-block-id' | 'stale-layout' | 'missing-anchor' | 'invalid-anchor' | 'multiple-pages' };

/**
 * Decide which DOM is allowed to stay visible without modifying editor state.
 *
 * Call after both document and selection updates, and after compositionend.
 * Use relocate=true after rebuilding pages: even the current block then needs
 * a fresh location. Callers apply DOM classes/position only, never setSelection
 * or setContent; the editor's live selection and undo history remain intact.
 */
export function planProjection({ state, activeBlockId, revision, layout, composing, relocate = false }: {
  state: EditorState;
  activeBlockId: string | null;
  revision: number;
  layout: ProjectionLayout | null;
  composing: boolean;
  relocate?: boolean;
}): ProjectionPlan {
  if (!activeBlockId) return { kind: 'inactive' };
  // Moving, hiding or reparenting an IME composition node can discard its text.
  if (composing) return { kind: 'defer' };
  const selection = state.selection;
  if (selection.empty && !selection.$head.parent.isTextblock && !(selection instanceof NodeSelection)) {
    return { kind: 'continuous', reason: 'selection-outside-block' };
  }
  const block = editorBlocks(state.doc).find(candidate => selection.ranges.every(range =>
    range.$from.pos >= candidate.pos && range.$to.pos <= candidate.pos + candidate.node.nodeSize));
  if (!block) return { kind: 'continuous', reason: 'selection-outside-block' };
  const id = block.node.attrs.id;
  if (typeof id !== 'string' || !id) return { kind: 'continuous', reason: 'missing-block-id' };
  const section = block.parentPos === null ? null : state.doc.nodeAt(block.parentPos);
  const target: ProjectionBlock = {
    id, pos: block.pos, node: block.node, sectionPos: block.parentPos,
    sectionId: typeof section?.attrs.id === 'string' ? section.attrs.id : null,
  };
  // Typing within the same block can keep its existing editing surface while a
  // fresh layout compiles. Its approximate current position is not a new mapping.
  if (id === activeBlockId && !relocate) return { kind: 'keep', block: target };
  if (!layout || layout.revision !== revision) return { kind: 'continuous', reason: 'stale-layout' };
  const anchor = layout.anchors.find(item => item.id === id && item.edge !== 'end');
  if (!anchor) return { kind: 'continuous', reason: 'missing-anchor' };
  if (!Number.isInteger(anchor.page) || anchor.page < 1 || anchor.page > layout.pageCount ||
      !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y) || anchor.x < 0 || anchor.y < 0 ||
      (anchor.width !== undefined && (!Number.isFinite(anchor.width) || anchor.width <= 0))) {
    return { kind: 'continuous', reason: 'invalid-anchor' };
  }
  const end = layout.anchors.find(item => item.id === id && item.edge === 'end');
  if (end && end.page !== anchor.page) return { kind: 'continuous', reason: 'multiple-pages' };
  return { kind: 'project', block: target, anchor };
}
