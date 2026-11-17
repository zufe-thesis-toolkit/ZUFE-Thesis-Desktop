import type { Editor } from '@tiptap/core';
import type { BibliographyEntry, NodeJSON, Project, Section, SectionKind, Target, ThesisInfo, ThesisResource } from './thesis';
import type { Compilation } from './workbench/native';
import type { MathRenderer } from './typst';

export type ThesisEditorMode = 'continuous' | 'accurate';
export type ThesisEditorRequest = 'resource' | 'reference' | 'citation' | 'link' | 'object' | 'metadata' | 'abstract';
export interface ThesisEditorState {
  canUndo: boolean; canRedo: boolean;
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; code: boolean;
  inTable: boolean; headingLevel: number;
  selectedBlockId: string | null;
  selection: { from: number; to: number };
  object: { id: string; type: string; attrs: Record<string, unknown> } | null;
  references: Target[]; brokenReferences: number;
  mode: ThesisEditorMode;
  fallbackReason?: string | null;
  search: { count: number; index: number };
}
export type ThesisCommand =
  | { type: 'undo' | 'redo' | 'setParagraph' | 'bold' | 'italic' | 'underline' | 'strike' | 'bulletList' | 'orderedList' | 'blockquote' }
  | { type: 'heading'; level: 1 | 2 | 3 }
  | { type: 'insertReference'; target: string; kind?: string }
  | { type: 'insertReference'; targets: string[] }
  | { type: 'insertResource'; resourceId: string }
  | { type: 'upsertResource'; resource: ThesisResource; assets?: Record<string, string> }
  | { type: 'deleteResource'; id: string }
  | { type: 'insertCode'; source?: string; language?: string; caption?: string }
  | { type: 'insertFootnote'; content?: string }
  | { type: 'updateInfo'; patch: Partial<ThesisInfo> }
  | { type: 'setBibliography'; entries: BibliographyEntry[] }
  | { type: 'setAbstracts'; abstractCn: NodeJSON; abstractEn: NodeJSON; keywordsCn: string[]; keywordsEn: string[] }
  | { type: 'updateObject'; id?: string; attrs: Record<string, unknown> }
  | { type: 'addSection'; kind: SectionKind; title?: string }
  | { type: 'updateSection'; id: string; patch: Partial<Pick<Section, 'title' | 'enabled'>> }
  | { type: 'moveSection'; id: string; before: string }
  | { type: 'deleteSection'; id: string }
  | { type: 'moveBlock'; id: string; before: string }
  | { type: 'moveBlockToSection'; id: string; sectionId: string }
  | { type: 'duplicateBlock' | 'deleteBlock'; id?: string }
  | { type: 'setLink'; href: string }
  | { type: 'color' | 'highlight'; value: string }
  | { type: 'find'; query: string }
  | { type: 'findNext'; direction?: 1 | -1 }
  | { type: 'replace'; replacement: string; all?: boolean };

export interface ThesisEditorOptions {
  /** Optional local development measurement; never includes document text. */
  onInputPaint?: (revision: number, inputToPaintMs: number, timings?: Record<string, number>) => void;
  /** Local visual feedback, independently measured from native compilation. */
  onLocalInputPaint?: (revision: number, durationMs: number, mode: 'line' | 'paragraph') => void;
  project: Project;
  onChange?: (project: Project) => void;
  onState?: (state: ThesisEditorState) => void;
  onSelection?: (state: ThesisEditorState) => void;
  onRequest?: (action: ThesisEditorRequest) => void;
  onError?: (error: Error) => void;
  renderMath?: MathRenderer;
  editable?: boolean;
  renderDatePicker?: (container: HTMLElement, value: string, onSelect: (date: string) => void) => () => void;
}
export interface ThesisEditorHandle {
  readonly editor: Editor;
  getProject(): Project;
  getState(): ThesisEditorState;
  dispatch(command: ThesisCommand): boolean;
  flush(options?: { snapshot?: boolean }): Project;
  setEditable(editable: boolean): void;
  setCompilation(compilation: Compilation | null): void;
  updateCompilation(compilation: Compilation | null): void;
  setMode(mode: ThesisEditorMode): void;
  setZoom(scale: number): void;
  focusBlock(id: string): void;
  focusCover(): void;
  focus(): void;
  destroy(): void;
}
