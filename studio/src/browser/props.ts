import type { Manuscript, SourceRange } from './selection-map';
import type { HeadingEdit, ManuscriptNames } from '../common/names';
import type { Dialogs, ThesisService, Asset, Issue, Target, ThesisTable, ThesisBlock } from '../common/protocol';
export interface WorkspaceProps {
  setDirty: (dirty: boolean) => void;
  setFlush: (flush: () => Promise<void>) => void;
  service: ThesisService;
  dialogs: Dialogs;
}
export interface EditorProps {
  root: string;
  service: Pick<ThesisService, 'asset'>;
  tables: ThesisTable[];
  blocks: ThesisBlock[];
  onTablePaste: (rows: string[][]) => void;
  id: string;
  group: number;
  onCursor: (line: number, column: number) => void;
  onFocus: () => void;
  value: string;
  onChange: (value: string, line: number, column: number, undo: boolean, edit?: HeadingEdit) => void;
  chapterId: string;
  names: ManuscriptNames;
  onSettings: (target: Target) => void;
  onQuery: (query?: { chapterId: string; line: number; text: string }) => void;
  dark: boolean;
  fontSize: number;
  wrap: boolean;
  lineNumbers: boolean;
  bib?: boolean;
  readOnly?: boolean;
  assets: Asset[];
  targets: Target[];
  issues: Issue[];
  onSelection: (range?: SourceRange) => void;
  jump?: { line: number; column?: number } | { range: SourceRange; keepFocus: boolean };
  insert?: { text: string };
}
export interface PreviewProps {
  teaching?: boolean;
  lessonFocus?: import('./lesson-preview').LessonFocus;
  pdf?: string;
  manuscript: Manuscript;
  selection?: SourceRange;
  onNavigate: (target: SourceRange | { field: string }, keepFocus: boolean) => void;
  /** True only when the PDF belongs to the current editor snapshot. */
  synchronized: boolean;
  jump?: {
    title: string;
    field?: string;
    value?: string;
    trail?: { label: string; title: string }[];
    anchors?: string[];
    line?: number;
  };
  zoom: 'width' | 'page' | '100';
}
