// Generated thesis files have one writer: the portable thesis document.
let paths = new Set<string>();
let owner: string | null = null;

export function setThesisManagedPaths(projectId: string | null, generated: readonly string[] = []): void {
  owner = projectId;
  paths = new Set(generated);
}

export function isThesisGeneratedPath(path: string): boolean {
  if (!owner) return false;
  const normalized = path.replace(/\\/g, "/").replace(/^\/+/, "");
  return normalized === ".thesis/document.json" || normalized.startsWith(".zufe/") || paths.has(normalized);
}
