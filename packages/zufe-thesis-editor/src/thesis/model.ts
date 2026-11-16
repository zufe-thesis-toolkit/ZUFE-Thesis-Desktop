/** Portable thesis data. Generated Typst is never parsed back into this model. */
export interface NodeJSON {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: NodeJSON[];
}

export type Degree = 'bachelor' | 'master' | 'doctor';
export type SectionKind = 'abstract-cn' | 'abstract-en' | 'body' | 'conclusion' | 'appendix' | 'acknowledgements';
export interface ThesisInfo {
  degree: Degree;
  reportStyle: 0 | 1 | 2;
  title: string;
  titleEn: string;
  author: string;
  department: string;
  major: string;
  studentId: string;
  supervisor: string;
  class: string;
  date: string;
  dateCn: string;
  dateEn: string;
  subtitleEnabled: boolean;
  subtitle: string;
  subtitleEn: string;
  keywordsCn: string[];
  keywordsEn: string[];
}
export interface Section {
  id: string;
  kind: SectionKind;
  title: string;
  enabled: boolean;
  content: NodeJSON;
}
export interface BibliographyEntry {
  id: string;
  key: string;
  type: string;
  fields: Record<string, string>;
}
export interface Project {
  schemaVersion: 1;
  id: string;
  revision: number;
  info: ThesisInfo;
  sections: Section[];
  bibliography: BibliographyEntry[];
  /** Project-relative asset paths mapped to base64 encoded original bytes. */
  assets: Record<string, string>;
}
export const PAPER_TYPES = [
  { degree: 'bachelor', reportStyle: 0, label: '本科毕业论文' },
  { degree: 'bachelor', reportStyle: 1, label: '本科专业实践一' },
  { degree: 'bachelor', reportStyle: 2, label: '本科专业实践二' },
  { degree: 'master', reportStyle: 0, label: '硕士学位论文' },
  { degree: 'doctor', reportStyle: 0, label: '博士学位论文' },
] as const;

export function newId(): string { return crypto.randomUUID(); }
export function walkDocument(node: NodeJSON, visit: (node: NodeJSON) => void): void {
  visit(node);
  node.content?.forEach(child => walkDocument(child, visit));
}
const ID_NODES = new Set(['paragraph', 'heading', 'image', 'table', 'tableCell', 'tableHeader', 'mathBlock', 'codeListing', 'bulletList', 'orderedList', 'blockquote', 'pageBreak', 'horizontalRule', 'reference', 'mathInline', 'footnote']);
export function normalizeDocument(content: NodeJSON, seen = new Set<string>()): NodeJSON {
  const result = structuredClone(content);
  walkDocument(result, node => {
    if (!ID_NODES.has(node.type)) return;
    node.attrs ??= {};
    const original = node.attrs.id;
    const id = typeof original === 'string' && /^[a-zA-Z0-9_-]+$/.test(original) && !seen.has(original) ? original : newId();
    node.attrs.id = id;
    seen.add(id);
  });
  return result;
}
export function normalizeProject(project: Project): Project {
  const result = structuredClone(project);
  const seen = new Set<string>();
  result.sections.forEach(section => { section.content = normalizeDocument(section.content, seen); });
  return result;
}

export function plainText(node: NodeJSON): string {
  return node.text ?? node.content?.map(plainText).join('') ?? '';
}
export function emptyDocument(): NodeJSON { return normalizeDocument({ type: 'doc', content: [{ type: 'paragraph' }] }); }
export function createSection(kind: SectionKind, title: string): Section {
  return { id: newId(), kind, title, enabled: true, content: emptyDocument() };
}
export function createProject(): Project {
  const body = createSection('body', '绪论');
  body.content = normalizeDocument({ type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '绪论' }] },
    { type: 'paragraph' },
  ] });
  return {
    schemaVersion: 1, id: newId(), revision: 0,
    info: { degree: 'bachelor', reportStyle: 0, title: '', titleEn: '', author: '', department: '', major: '', studentId: '', supervisor: '', class: '', date: '', dateCn: '', dateEn: '', subtitleEnabled: false, subtitle: '', subtitleEn: '', keywordsCn: [], keywordsEn: [] },
    sections: [createSection('abstract-cn', '中文摘要'), createSection('abstract-en', '英文摘要'), body, createSection('conclusion', '结论'), createSection('acknowledgements', '致谢')],
    bibliography: [], assets: {},
  };
}

const SECTION_KINDS = new Set<SectionKind>(['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements']);
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function validateNode(value: unknown, depth = 0): asserts value is NodeJSON {
  assert(depth < 100, '文档嵌套层级过深');
  assert(record(value) && typeof value.type === 'string', '文档节点格式不正确');
  assert(value.text === undefined || typeof value.text === 'string', '文字内容必须是文本');
  assert(value.attrs === undefined || record(value.attrs), '节点属性格式不正确');
  if (value.content !== undefined) { assert(Array.isArray(value.content), '节点内容必须是数组'); value.content.forEach(child => validateNode(child, depth + 1)); }
  if (value.marks !== undefined) { assert(Array.isArray(value.marks), '文字格式必须是数组'); value.marks.forEach(mark => assert(record(mark) && typeof mark.type === 'string' && (mark.attrs === undefined || record(mark.attrs)), '文字格式不正确')); }
}
export function safeAssetPath(path: string): boolean {
  return /^assets\/[a-zA-Z0-9_./-]+$/.test(path) && !path.split('/').some(part => part === '..' || part === '.' || !part);
}
export function validateProject(value: unknown): Project {
  assert(record(value) && value.schemaVersion === 1, '不支持此论文文件版本');
  assert(typeof value.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(value.id), '论文 ID 不正确');
  assert(Number.isSafeInteger(value.revision) && Number(value.revision) >= 0, '论文版本号不正确');
  assert(record(value.info), '论文信息缺失');
  const info = value.info;
  assert(['bachelor', 'master', 'doctor'].includes(String(info.degree)), '学位类型不正确');
  assert([0, 1, 2].includes(Number(info.reportStyle)) && typeof info.reportStyle === 'number', '论文类型不正确');
  assert(info.degree === 'bachelor' || info.reportStyle === 0, '硕士与博士仅支持学位论文');
  const defaults = createProject().info;
  for (const [key, defaultValue] of Object.entries(defaults)) {
    if (Array.isArray(defaultValue)) assert(Array.isArray(info[key]) && (info[key] as unknown[]).every(x => typeof x === 'string'), '关键词必须是文字数组');
    else assert(typeof info[key] === typeof defaultValue, `论文信息字段不正确：${key}`);
  }
  assert(Array.isArray(value.sections) && value.sections.length > 0, '论文至少需要一个部分');
  const ids = new Set<string>();
  const singletons = new Set<string>();
  for (const section of value.sections) {
    assert(record(section) && typeof section.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(section.id) && !ids.has(section.id), '章节 ID 重复或无效');
    ids.add(section.id);
    assert(SECTION_KINDS.has(section.kind as SectionKind) && typeof section.title === 'string' && typeof section.enabled === 'boolean', '章节信息不正确');
    if (section.kind !== 'body' && section.kind !== 'appendix') { assert(!singletons.has(String(section.kind)), '摘要、结论与致谢各最多一个'); singletons.add(String(section.kind)); }
    validateNode(section.content);
    assert(section.content.type === 'doc', '章节必须保存完整文档');
    walkDocument(section.content, node => {
      const id = node.attrs?.id;
      if (id !== undefined && id !== null) { assert(typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id) && !ids.has(id), '内容块 ID 重复或无效'); ids.add(id); }
    });
  }
  assert(Array.isArray(value.bibliography), '文献库格式不正确');
  const keys = new Set<string>();
  for (const entry of value.bibliography) {
    assert(record(entry) && typeof entry.id === 'string' && !ids.has(entry.id), '文献 ID 重复'); ids.add(entry.id);
    assert(typeof entry.key === 'string' && /^[^\s{}(),#%"\\]+$/.test(entry.key) && !keys.has(entry.key), '文献引用键无效或重复'); keys.add(entry.key);
    assert(typeof entry.type === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(entry.type) && record(entry.fields) && Object.values(entry.fields).every(v => typeof v === 'string'), '文献字段格式不正确');
    assert(Object.keys(entry.fields).every(k => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(k)), '文献字段名称无效');
  }
  assert(record(value.assets) && Object.entries(value.assets).every(([path, data]) => safeAssetPath(path) && typeof data === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(data)), '图片资源路径或数据无效');
  return structuredClone(value) as unknown as Project;
}

/** Duplicate a selection: remap references only if their targets are copied too. */
export function duplicateBlocks(blocks: NodeJSON[]): NodeJSON[] {
  const result = structuredClone(blocks);
  const ids = new Map<string, string>();
  result.forEach(block => walkDocument(block, node => {
    const id = node.attrs?.id;
    if (typeof id === 'string') { const replacement = newId(); ids.set(id, replacement); node.attrs!.id = replacement; }
  }));
  result.forEach(block => walkDocument(block, node => {
    if (node.type === 'reference' && typeof node.attrs?.target === 'string') node.attrs.target = ids.get(node.attrs.target) ?? node.attrs.target;
  }));
  return result;
}
