export interface Compilation {
  inputTiming?: { generateMs: number; invokeMs: number; receivedAt: number };
  revision: number; pages: string[]; diagnostics: string[];
  mappings: Record<string, unknown>[]; compilerVersion: string; compatibility: boolean;
  references: { label: string; number: string; page?: number; x?: number; y?: number }[];
  citations: { key: string; numbers: string[] }[];
  layout?: import('./layout-types').GlyphLayout;
  sourceMap?: import('../thesis/source-map').SourceMapEntry[];
}
