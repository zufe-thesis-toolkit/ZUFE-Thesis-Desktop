export type Files = Record<string, string>; // Editable UTF-8 sources and resource catalogs.
export type CellAlignment = 'left' | 'center' | 'right';
// Coordinates are zero based. A merged cell owns the text at its top left.
// For a diagonal, that text is the lower label. The upper label is independent.
export type TableCellLayout = {
  row: number;
  column: number;
  rowSpan: number;
  colSpan: number;
  diagonal?: { direction: 'down' | 'up'; upper: string };
};
export type TableData = {
  rows: string[][];
  alignment?: CellAlignment[][];
  cells?: TableCellLayout[];
};
export type ThesisTable = TableData & { key: string; name: string };
export type ThesisBlock = {
  kind: 'code' | 'equation';
  key: string;
  name: string;
  source: string;
  language?: string;
};
export interface BlockUse {
  line: number;
  blockKey: string;
  key?: string;
  caption?: string;
  original?: string;
}
export interface TableUse {
  line: number;
  tableKey: string;
  key?: string;
  title: string;
  rules?: string[];
  original?: string;
}
export interface Chapter {
  id: string;
  title: string;
  kind: 'body' | 'abstract-cn' | 'abstract-en' | 'conclusion' | 'appendix' | 'acknowledgements';
  text: string;
  path: string;
  readonly?: boolean;
  /** The chapter has an article file but no #include in the thesis. */
  detached?: boolean;
  /** Captions and stable labels omitted from single-line image references in the editor. */
  figures?: { line: number; assetPath: string; title: string; key?: string; width?: number }[];
  tableUses?: TableUse[];
  blockUses?: BlockUse[];
}
export type Info = Record<string, string | boolean | number | string[]>;
export interface Paper {
  info: Info;
  chapters: Chapter[];
  /** Paths only. Binary data stays in the asset library. */
  imagePaths?: string[];
  imageReferences?: Record<string, string>;
  tables?: ThesisTable[];
  blocks?: ThesisBlock[];
  bib: string; /* opaque round-trip state, document.ts may add more optional fields */
}
export interface Issue {
  message: string;
  missingReference?: string;
  // One-based UTF-16 columns for diagnostics in the visible editor text.
  column?: number;
  endColumn?: number;
  severity: 'error' | 'warning';
  chapterId?: string;
  line?: number;
  path?: string;
}
export interface Target {
  kind: 'figure' | 'table' | 'equation' | 'code' | 'algorithm' | 'section' | 'bib';
  key: string;
  title: string;
  chapterLabel?: string;
  displayName?: string;
  sectionLabel?: string;
  assetPath?: string;
  width?: number;
  table?: ThesisTable;
  block?: ThesisBlock;
  caption?: string;
  chapterId?: string;
  line?: number;
}
export interface Asset {
  path: string;
  originalPath?: string;
  /** The editable suffix in @fig-workflow, independent of the displayed filename. */
  reference?: string;
  referenceEdited?: boolean;
  name: string;
  data?: string;
} // path = assets/a.png; name e.g. a; data = raw base64 for newly added files only
export interface Draft {
  paper: Paper;
  assets: Asset[];
}
// Non-path identity for an ephemeral editor session. It is never registered
// as an open filesystem project, so normal write methods cannot target it.
export const sandboxPrefix = 'zufe-sandbox:';
export const isSandbox = (root?: string) => !!root?.startsWith(sandboxPrefix);

export interface Project {
  root: string;
  files: Files;
  assets: Asset[];
  revision: string;
  draft?: Draft;
  recoveryWarning?: string;
}
export interface Snapshot {
  root: string;
  files: Files;
  assets: Asset[];
  revision: string;
}
export interface Render {
  pdf?: string;
  issues: Issue[];
  reviewPath?: string;
} // raw base64, no prefix
export type FontSource = 'bundled' | 'project' | 'downloaded' | 'imported' | 'system';
export interface Font {
  name: string;
  available: boolean;
  bundled?: boolean;
  optional?: boolean;
  sources: FontSource[];
  selected?: FontSource;
  preference?: FontSource;
}
export type WorkspacePlace = { name: string; path: string };
export interface WorkspaceDirectory {
  path: string;
  parent: string;
  items: (WorkspacePlace & { kind: 'folder' | 'workspace' | 'invalid' })[];
  selected?: string;
}
export interface ThesisService {
  browse(path: string): Promise<WorkspaceDirectory>;
  open(root: string): Promise<Project>;
  create(root: string, info: Info): Promise<Project>; // root is new or empty
  /** A retry after transport loss reuses the same request id. Never persisted to the thesis. */
  save(s: Snapshot, requestId?: string): Promise<Project>;
  saveInfo(root: string, revision: string, info: Info, draft: Draft | null, requestId?: string): Promise<Project>;
  draft(root: string, revision: string, data: Draft | null): Promise<void>;
  render(s: Snapshot): Promise<Render>;
  releaseSandbox(root: string): Promise<void>;
  exportPdf(s: Snapshot, destination: string): Promise<Render>;
  fonts(sandbox?: boolean): Promise<Font[]>;
  downloadFont(name: string, sandbox?: boolean): Promise<Font[]>;
  selectFont(name: string, source: FontSource | 'auto', sandbox?: boolean): Promise<Font[]>;
  importFonts(directory: string, sandbox?: boolean): Promise<Font[]>;
  asset(root: string, path: string): Promise<string>; // raw base64 for preview
}
export interface Dialogs {
  places(): Promise<WorkspacePlace[]>;
  folder(title: string): Promise<string | undefined>;
  save(title: string, name: string): Promise<string | undefined>;
  pdf: {
    choose(name: string): Promise<string | undefined>;
    action(path: string, action: 'open' | 'reveal'): Promise<string | undefined>;
  };
}
export const PROJECT_NOT_OPEN = '请先打开论文。';
export const SERVICE_PATH = '/services/zufe-thesis';
