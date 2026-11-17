import { describe, expect, it } from 'vitest';
import { buildRegistry, createProject, createSection, PAPER_TYPES, duplicateBlocks, findBrokenReferences, generateProject, normalizeDocument, parseBibTeX, serializeBibTeX, tableGrid, validateProject, type NodeJSON } from './index';

describe('portable thesis data', () => {
  it('roundtrips project data and rejects unsupported or conflicting schema', () => {
    const project = createProject();
    expect(validateProject(JSON.parse(JSON.stringify(project)))).toEqual(project);
    expect(() => validateProject({ ...project, schemaVersion: 1 })).toThrow('版本');
    expect(() => validateProject({ ...project, assets: { 'assets/../../secret': 'YQ==' } })).toThrow('资源');
    project.info.degree = 'master'; project.info.reportStyle = 2;
    expect(() => validateProject(project)).toThrow('仅支持');
  });
  it('keeps identity through normalization and remaps only copied internal references', () => {
    const doc = normalizeDocument({ type: 'doc', content: [
      { type: 'image', attrs: { id: 'image-a', path: 'assets/a.png' } },
      { type: 'paragraph', content: [{ type: 'reference', attrs: { target: 'image-a' } }, { type: 'reference', attrs: { target: 'external' } }] },
    ] });
    expect(normalizeDocument(doc)).toEqual(doc);
    const copies = duplicateBlocks(doc.content!);
    expect(copies[0].attrs!.id).not.toBe('image-a');
    expect(copies[1].content![0].attrs!.target).toBe(copies[0].attrs!.id);
    expect(copies[1].content![1].attrs!.target).toBe('external');
  });
  it('tracks missing and disabled targets without inventing numbers', () => {
    const project = createProject();
    const body = project.sections.find(section => section.kind === 'body')!;
    const target = body.content.content![0].attrs!.id;
    project.sections[0].content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'reference', attrs: { target } }] }] });
    expect(findBrokenReferences(project)).toEqual([]);
    body.enabled = false;
    expect(findBrokenReferences(project)[0].reason).toBe('disabled');
    body.enabled = true; body.content.content!.shift();
    expect(findBrokenReferences(project)[0].reason).toBe('missing');
    expect(buildRegistry(project).some(target => 'number' in target)).toBe(false);
  });
  it('reuses the current registry for anonymous, disabled and missing reference checks', () => {
    const project = createProject();
    const acknowledgement = project.sections.find(section => section.kind === 'acknowledgements')!;
    acknowledgement.content = normalizeDocument({ type: 'doc', content: [{ type: 'heading', attrs: { id: 'thanks-target', level: 1 }, content: [{ type: 'text', text: '致谢内容' }] }] });
    project.sections[2].content.content!.push({ type: 'paragraph', content: ['thanks-target', 'missing-target'].map(target => ({ type: 'reference', attrs: { target } })) });
    for (const anonymous of [false, true]) {
      const registry = Object.freeze(buildRegistry(project, anonymous));
      const actual = findBrokenReferences(project, anonymous, registry);
      expect(actual).toEqual(findBrokenReferences(project, anonymous));
      expect(actual.map(item => [item.target, item.reason])).toEqual(anonymous ? [['thanks-target', 'disabled'], ['missing-target', 'missing']] : [['missing-target', 'missing']]);
    }
    acknowledgement.enabled = false;
    expect(findBrokenReferences(project, false, buildRegistry(project))).toEqual(findBrokenReferences(project));
  });
});

describe('BibTeX', () => {
  it('parses nested braces, quoted values, macros and concatenation while preserving unknown fields', () => {
    const source = '@string{journal = "Journal of " # {Economics}}\n@article{smith2026, title={A {Nested} title}, author="Smith, Jane", year=2026, journal=journal, custom={A,B}, month=jan}\n';
    const entries = parseBibTeX(source);
    expect(entries[0].fields).toEqual({ title: 'A {Nested} title', author: 'Smith, Jane', year: '2026', journal: 'Journal of Economics', custom: 'A,B', month: 'January' });
    expect(parseBibTeX(serializeBibTeX(entries))[0].fields).toEqual(entries[0].fields);
  });
  it('rejects duplicates, undefined macros and truncated records explicitly', () => {
    expect(() => parseBibTeX('@book{a,title={a}} @book{a,title={b}}')).toThrow('重复');
    expect(() => parseBibTeX('@book{a,title=unknown}')).toThrow('字符串宏');
    expect(() => parseBibTeX('@book{a,title={unfinished')).toThrow('未闭合');
  });
});

describe('template serialization', () => {
  it.each(PAPER_TYPES)('preserves genuinely empty sections in a new $label without adding fake manuscript text', paperType => {
    const project = createProject();
    project.info.degree = paperType.degree; project.info.reportStyle = paperType.reportStyle;
    project.info.title = '空白论文';
    project.sections.push(createSection('appendix', '附录'));
    project.sections.forEach(section => { section.content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph' }, { type: 'paragraph' }] }); });
    const original = structuredClone(project);
    for (const preview of [true, false]) {
      const files = generateProject(project, { preview });
      for (const section of project.sections) {
        const source = files[`chapters/${section.id}.typ`];
        if (paperType.reportStyle !== 0 && section.kind === 'acknowledgements') { expect(source).toBeUndefined(); continue; }
        expect(source).toContain('#desktop-block(');
        expect(source).not.toMatch(/请填写|待填写|在此输入/);
        const unwrapped = source.replace(/#desktop-block\("[^"]+"\)\[\]/g, '');
        if (section.kind === 'body') expect(unwrapped.replace(/^#import .*$/gm, '').trim()).toBe('');
        else expect(unwrapped).toMatch(/\[\s*\]\s*$/);
      }
    }
    expect(project).toEqual(original);
  });
  it('always edits the named original; anonymous export is a separate request', () => {
    const project = createProject();
    project.info.title = '标题"\\\n后';
    const files = generateProject(project);
    expect(files['main.typ']).toContain('anonymous: false');
    expect(files['main.typ']).toContain('title: "标题\\"\\\\\\n后"');
    expect(Object.keys(files).filter(path => path.startsWith('chapters/'))).toHaveLength(5);
    const anonymous = generateProject(project, { anonymous: true, preview: false });
    const acknowledgement = project.sections.find(section => section.kind === 'acknowledgements')!;
    expect(anonymous[`chapters/${acknowledgement.id}.typ`]).toBeUndefined();
    expect(project.sections).toHaveLength(5);
  });
  it('blocks missing targets on export but keeps a marked draft preview', () => {
    const project = createProject(); project.info.title = '测试';
    project.sections[2].content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'reference', attrs: { target: 'deleted' } }] }] });
    expect(Object.values(generateProject(project)).join('\n')).toContain('引用目标已不存在');
    expect(() => generateProject(project, { preview: false })).toThrow('失效引用');
  });
  it('serializes explicit merged-cell coordinates, and refuses header/body crossing', () => {
    const paragraph = (text: string): NodeJSON[] => [{ type: 'paragraph', content: [{ type: 'text', text }] }];
    const table: NodeJSON = { type: 'table', attrs: { headerRows: 1, caption: '统计' }, content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2, align: 'center' }, content: paragraph('表头') }] },
      { type: 'tableRow', content: [{ type: 'tableCell', attrs: { rowspan: 2, align: 'right' }, content: paragraph('A') }, { type: 'tableCell', content: paragraph('B') }] },
      { type: 'tableRow', content: [{ type: 'tableCell', content: paragraph('C') }] },
    ] };
    expect(tableGrid(table).map(cell => [cell.x, cell.y])).toEqual([[0, 0], [0, 1], [1, 1], [1, 2]]);
    const project = createProject();
    project.sections[2].content = normalizeDocument({ type: 'doc', content: [table] });
    const source = Object.values(generateProject(project)).join('\n');
    expect(source).toContain('x: 0, y: 1, colspan: 1, rowspan: 2');
    expect(source).toContain('desktop-table');
    expect(source).toContain('align: center');
    expect(source).toContain('align: right');
    project.sections[2].content.content![0].attrs!.headerRows = 2;
    const before = structuredClone(project);
    const draft = Object.values(generateProject(project)).join('\n');
    expect(draft).toContain('表格待修复：合并不能跨越表头与正文边界');
    expect(draft).toContain('kind: table');
    expect(project).toEqual(before);
    project.info.title = '合并表格测试';
    expect(() => generateProject(project, { preview: false })).toThrow('表头与正文');
  });
});
