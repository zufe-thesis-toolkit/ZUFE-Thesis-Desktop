import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { WorkspaceDirectory } from '../common/protocol';
import { isWorkspacePath } from '../common/workspace';
import { absolute, isWorkspaceFolder } from './files';

export async function browseWorkspaces(input: string): Promise<WorkspaceDirectory> {
  const target = absolute(input);
  const selected = isWorkspacePath(target) ? target : undefined;
  const path = selected ? dirname(target) : target;
  if (basename(path).toLowerCase() === '.zufe') throw new Error('请选择论文工作区所在的位置。');
  const folders = await readdir(path, { withFileTypes: true }).catch(() => {
    throw new Error('无法访问此位置，请检查路径或选择其他位置。');
  });
  const items: WorkspaceDirectory['items'] = [];
  for (const file of folders) {
    if (!file.isDirectory() || file.name.startsWith('.')) continue;
    const child = join(path, file.name);
    const kind = !isWorkspacePath(child) ? 'folder' : (await isWorkspaceFolder(child)) ? 'workspace' : 'invalid';
    items.push({ name: file.name, path: child, kind });
  }
  const names = new Intl.Collator('zh-CN', { numeric: true });
  items.sort(
    (a, b) => Number(b.kind === 'workspace') - Number(a.kind === 'workspace') || names.compare(a.name, b.name),
  );
  if (selected && !items.some((item) => item.path === selected && item.kind === 'workspace'))
    throw new Error('此位置没有可打开的 .zufe 论文工作区。');
  return { path, parent: dirname(path), items, selected };
}
