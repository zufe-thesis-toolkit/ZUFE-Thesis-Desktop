export type MathRenderer = (source: string) => Promise<string>;
/** The application supplies its compiler; editor instances never share a project path. */
export async function renderFragmentSvg(_body: string): Promise<string> {
  throw new Error('公式预览尚未连接排版服务。');
}
