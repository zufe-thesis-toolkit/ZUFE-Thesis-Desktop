import { isDesktop } from '../desktop';
export interface Compilation {
  revision: number; pages: string[]; diagnostics: string[];
  mappings: Record<string, unknown>[]; compilerVersion: string; compatibility: boolean;
  references: { label: string; number: string; page?: number; x?: number; y?: number }[];
  citations: { key: string; numbers: string[] }[];
}
export async function invoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!isDesktop()) throw new Error('请在桌面应用中打开论文，以使用本机文件与准确排版。');
  return (await import('@tauri-apps/api/core')).invoke<T>(command, args);
}
export async function directory(): Promise<string | null> {
  if (!isDesktop()) throw new Error('打开文件夹需要桌面应用。');
  const value = await (await import('@tauri-apps/plugin-dialog')).open({ directory: true });
  return typeof value === 'string' ? value : null;
}
export async function pdfPath(name: string): Promise<string | null> {
  return (await import('@tauri-apps/plugin-dialog')).save({ defaultPath: `${name || '论文'}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
}
