import type { Dialogs, ThesisService, Asset, Issue, Target, ThesisTable } from '../common/protocol';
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
  onTablePaste: (rows: string[][]) => void;
  id: string;
  group: number;
  onCursor: (line: number, column: number) => void;
  onFocus: () => void;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  dark: boolean;
  fontSize: number;
  wrap: boolean;
  lineNumbers: boolean;
  bib?: boolean;
  readOnly?: boolean;
  assets: Asset[];
  targets: Target[];
  issues: Issue[];
  jump?: { line: number; column?: number };
  insert?: { text: string };
}
export interface PreviewProps {
  pdf?: string;
  jump?: { title: string; field?: string; value?: string };
  page?: number;
  zoom: 'width' | 'page' | '100';
}
