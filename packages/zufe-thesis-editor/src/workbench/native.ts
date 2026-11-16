export interface Compilation {
  revision: number; pages: string[]; diagnostics: string[];
  mappings: Record<string, unknown>[]; compilerVersion: string; compatibility: boolean;
  references: { label: string; number: string; page?: number; x?: number; y?: number }[];
  citations: { key: string; numbers: string[] }[];
}
