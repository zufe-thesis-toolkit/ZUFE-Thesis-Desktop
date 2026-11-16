/** Commands consumed by Oleafly's original toolbar and picker components. */
export interface ThesisPickerEntry {
  id: string;
  label: string;
  detail: string;
}
export type ThesisToolbarAction = "undo" | "redo" | "heading" | "bold" | "italic" | "underline" | "strike"
  | "code" | "link" | "reference" | "bibliography" | "object" | "footnote" | "quote" | "image"
  | "table" | "bulletList" | "orderedList" | "math" | "displayMath" | "alignedMath" | "fraction"
  | "codeBlock" | "symbol" | "find";
export interface ThesisToolbarPort {
  run(action: ThesisToolbarAction, payload?: Record<string, unknown>): void;
  references: readonly ThesisPickerEntry[];
  citations: readonly ThesisPickerEntry[];
  insertReference(id: string): void;
}
