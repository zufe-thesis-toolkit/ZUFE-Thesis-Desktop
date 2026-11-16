import type { EditorState } from '@tiptap/pm/state';

/** Keep literal @ characters in email addresses, code and IME input. */
export function shouldOpenReference(state: EditorState, from: number, text: string, composing: boolean): boolean {
  if (text !== '@' || composing) return false;
  const position = state.doc.resolve(from);
  if (!position.parent.isTextblock) return false;
  for (let depth = position.depth; depth > 0; depth--) {
    const node = position.node(depth);
    if (node.type.spec.code || node.type.name === 'codeListing') return false;
  }
  if ((state.storedMarks ?? position.marks()).some(mark => mark.type.name === 'code')) return false;
  if (position.parentOffset === 0) return true;
  const previous = position.parent.textBetween(position.parentOffset - 1, position.parentOffset, '', '\uFFFC');
  return /\s/u.test(previous);
}
