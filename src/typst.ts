import { invoke } from './workbench/native';
let projectPath: string | null = null;
export function setFragmentProject(path: string | null) { projectPath = path; }
/** Math uses the same native compiler as the thesis, including its font policy. */
export async function renderFragmentSvg(body: string): Promise<string> {
  return invoke<string>('native_fragment', { source: body, path: projectPath });
}
export async function renderSvg(source: string): Promise<string> {
  return invoke<string>('native_fragment', { source, path: projectPath });
}
export async function renderPdf(_source: string): Promise<Uint8Array> {
  throw new Error('请通过论文导出窗口导出 PDF。');
}
