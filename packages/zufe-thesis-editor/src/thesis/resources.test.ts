import { describe, expect, it } from 'vitest';
import { createProject, createResource, duplicateBlocks, normalizeDocument, resourceUsages, validateProject, validateResource } from './model';
import { buildRegistry, findBrokenReferences } from './references';
import { generateMappedProject, generateProject } from './serialize';

function fixture() {
  const project = createProject(); project.info.title = '资源库论文';
  const resource = { ...createResource('equation'), name: '增长率', content: { type: 'mathBlock', attrs: { src: 'g = (y_1-y_0) / y_0' } } };
  project.resources.push(resource);
  project.sections[2].content = normalizeDocument({ type: 'doc', content: [
    { type: 'resourceBlock', attrs: { id: 'first', resourceId: resource.id } },
    { type: 'resourceBlock', attrs: { id: 'second', resourceId: resource.id } },
    { type: 'paragraph', content: [{ type: 'reference', attrs: { target: 'first' } }] },
  ] });
  return { project, resource };
}

describe('independent resource library', () => {
  it('requires current resource architecture and rejects embedded article objects', () => {
    const { project } = fixture();
    expect(validateProject(project)).toEqual(project);
    expect(() => validateProject({ ...project, schemaVersion: 1 })).toThrow('版本');
    expect(() => validateProject({ ...project, resources: undefined })).toThrow('资源库');
    project.sections[2].content.content!.push({ type: 'mathBlock', attrs: { src: 'x' } });
    expect(() => validateProject(project)).toThrow('必须通过资源库');
  });
  it('assigns separate compiler labels to placements while edits update all uses', () => {
    const { project, resource } = fixture();
    expect(resourceUsages(project, resource.id).map(use => use.blockId)).toEqual(['first', 'second']);
    expect(buildRegistry(project).map(item => item.label)).toEqual(['eq:first', 'eq:second']);
    resource.content.attrs!.src = 'g = 2';
    const source = generateProject(project, { preview: false })[`chapters/${project.sections[2].id}.typ`];
    expect(source.match(/g = 2/g)).toHaveLength(2);
    expect(source).toContain('<eq:first>'); expect(source).toContain('<eq:second>');
    expect(source).toContain('#ref(label("eq:first"))');
    project.sections[2].content.content!.reverse();
    expect(buildRegistry(project).map(item => item.label)).toEqual(['eq:second', 'eq:first']);
    expect(findBrokenReferences(project)).toEqual([]);
  });
  it('keeps copied placements linked to the same resource but remaps local cross-references', () => {
    const { project, resource } = fixture();
    const copies = duplicateBlocks(project.sections[2].content.content!);
    expect(copies[0].attrs!.resourceId).toBe(resource.id);
    expect(copies[0].attrs!.id).not.toBe('first');
    expect(copies[2].content![0].attrs!.target).toBe(copies[0].attrs!.id);
  });
  it('maps all resource text to one atom without creating editable table cells', () => {
    const { project } = fixture();
    const mapped = generateMappedProject(project);
    expect(mapped.files).toEqual(generateProject(project));
    const placements = mapped.sourceMap.filter(entry => ['first', 'second'].includes(entry.blockId));
    expect(placements).toHaveLength(2);
    expect(placements.every(entry => entry.to - entry.from === 1)).toBe(true);
  });
  it('validates names, captions, asset ownership and merged table structure before use', () => {
    const table = { ...createResource('table'), name: '调查结果', caption: '样本统计' };
    expect(() => validateResource(table)).not.toThrow();
    table.content.content![1].content!.pop();
    expect(() => validateResource(table)).toThrow('行列不完整');
    expect(() => validateResource({ ...createResource('equation'), name: '' })).toThrow('资源名称');
    expect(() => validateResource({ ...createResource('equation'), name: '错误公式', content: { type: 'mathBlock', attrs: { src: '$x$' } } })).toThrow('分隔符');
    const project = createProject();
    project.resources.push({ ...createResource('image'), name: '图', caption: '图题', content: { type: 'image', attrs: { path: 'assets/a.png' } } });
    expect(() => validateProject(project)).toThrow('文件缺失');
    project.assets['assets/a.png'] = 'AA==';
    expect(() => validateProject(project)).not.toThrow();
  });
  it('marks references to a removed placement as broken while the reusable resource remains', () => {
    const { project, resource } = fixture();
    project.sections[2].content.content!.shift();
    expect(resourceUsages(project, resource.id)).toHaveLength(1);
    expect(findBrokenReferences(project)).toMatchObject([{ target: 'first', reason: 'missing' }]);
    expect(() => generateProject(project, { preview: false })).toThrow('失效引用');
  });
  it('saves and exports fully covered table rows after merging across all columns', () => {
    const project = createProject(); project.info.title = '合并单元格';
    const table = { ...createResource('table'), name: '调查结果', caption: '样本统计' };
    table.content.content![1].content = [{ type: 'tableCell', attrs: { colspan: 3, rowspan: 2 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '合并两行与三列' }] }] }];
    table.content.content![2].content = [];
    project.resources = [table];
    project.sections[2].content = normalizeDocument({ type: 'doc', content: [{ type: 'resourceBlock', attrs: { resourceId: table.id } }] });
    const saved = validateProject(JSON.parse(JSON.stringify(project)));
    expect(saved.resources[0].content.content![2].content).toEqual([]);
    const source = Object.values(generateProject(saved, { preview: false })).join('\n');
    expect(source).toContain('x: 0, y: 1, colspan: 3, rowspan: 2');
    expect(source).toContain('合并两行与三列');
    table.content.content![1].content![0].attrs!.rowspan = 1;
    expect(() => validateResource(table)).toThrow('行列不完整');
  });
});
