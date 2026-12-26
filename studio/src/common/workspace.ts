export const workspaceSuffix = '.zufe';

export function workspaceName(name: string): string {
  return name.toLowerCase().endsWith(workspaceSuffix) ? name : name + workspaceSuffix;
}

export function isWorkspacePath(path: string): boolean {
  // The template's hidden .zufe directory is never a workspace in its own right.
  const name = path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .at(-1)!;
  return name.toLowerCase().endsWith(workspaceSuffix) && /[^.\s]/.test(name.slice(0, -workspaceSuffix.length));
}
