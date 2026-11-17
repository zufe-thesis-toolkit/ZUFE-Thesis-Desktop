import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createProject, createResource, createSection, normalizeDocument, validateProject } from '../thesis/model';
import { generateMappedProject } from '../thesis/serialize';
import { mapPageGlyphs } from './page-geometry';
import type { GlyphLayout } from './layout-types';

const fixtures: string[] = [];
afterAll(() => fixtures.forEach(path => rmSync(path, { recursive: true, force: true })));
describe.skipIf(process.env.ZUFE_NATIVE_TEST !== '1')('native resource placements', () => {
  it('exports shared image, table and equation resources with placement numbering and atomic mapping', () => {
    const project = createProject(); project.info.title = '资源库验证';
    const image = { ...createResource('image'), name: '实验图', caption: '实验结果', note: '资源库维护', content: { type: 'image', attrs: { path: 'assets/sample.svg', width: 25 } } };
    const table = { ...createResource('table'), name: '统计表', caption: '统计结果' };
    for (const [row, values] of [['指标', '数量', '备注'], ['有效样本', '1200', '核验通过'], ['无效样本', '5', '已排除']].entries())
      values.forEach((text, column) => { table.content.content![row].content![column].content = [{ type: 'paragraph', content: [{ type: 'text', text }] }]; });
    const merged = structuredClone(table); merged.id = crypto.randomUUID(); merged.name = '合并统计表'; merged.caption = '合并统计结果';
    merged.content.content![1].content = [{ type: 'tableCell', attrs: { colspan: 3, rowspan: 2 }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '资源合并单元格' }] }] }];
    merged.content.content![2].content = [];
    const equation = { ...createResource('equation'), name: '勾股公式', content: { type: 'mathBlock', attrs: { src: 'x^2 + y^2 = z^2' } } };
    project.resources = [image, table, merged, equation];
    project.assets['assets/sample.svg'] = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40" fill="#458fe4"/></svg>').toString('base64');
    const body = project.sections[2];
    body.content = normalizeDocument({ type: 'doc', content: [
      { type: 'heading', attrs: { id: 'chapter-one', level: 1 }, content: [{ type: 'text', text: '第一章' }] },
      { type: 'resourceBlock', attrs: { id: 'image-one', resourceId: image.id } },
      { type: 'resourceBlock', attrs: { id: 'image-two', resourceId: image.id } },
      { type: 'resourceBlock', attrs: { id: 'table-one', resourceId: table.id } },
      { type: 'resourceBlock', attrs: { id: 'table-merged', resourceId: merged.id } },
      { type: 'resourceBlock', attrs: { id: 'equation-one', resourceId: equation.id } },
      { type: 'paragraph', content: ['image-one', 'image-two', 'table-one', 'equation-one'].map(target => ({ type: 'reference', attrs: { target } })) },
    ] });
    const second = createSection('body', '第二章');
    second.content = normalizeDocument({ type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '第二章' }] }, { type: 'paragraph' }] });
    project.sections.splice(3, 0, second);
    const root = mkdtempSync(join(tmpdir(), 'zufe-resources-native-')); fixtures.push(root);
    cpSync(resolve('resources/template'), root, { recursive: true });
    for (const [file, bytes] of Object.entries(project.assets)) { const path = join(root, file); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, Buffer.from(bytes, 'base64')); }
    const compile = (name: string) => {
      validateProject(project);
      const generated = generateMappedProject(project, { preview: false });
      for (const [file, content] of Object.entries(generated.files)) { const path = join(root, file); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, content); }
      const query = '{ import ".zufe/src/styles/body.typ": number-at; query(selector(figure).or(math.equation)).filter(it => it.has("label")).map(it => (label: str(it.label), number: number-at(it))) }';
      const result = spawnSync(resolve('src-tauri/binaries/zufe-typst-aarch64-apple-darwin'), ['compile', '--root', root, '--ignore-system-fonts', '--font-path', resolve('.cache/fonts'), '--input', 'desktop-map=true', '--zufe-layout', join(root, `${name}.json`), '--zufe-query', query, join(root, 'main.typ'), join(root, `${name}.pdf`)], { encoding: 'utf8', env: { ...process.env, TYPST_ZUFE_COMPAT: '1', SOURCE_DATE_EPOCH: '0' } });
      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(join(root, `${name}.pdf`)).subarray(0, 5).toString()).toBe('%PDF-');
      const svg = spawnSync(resolve('src-tauri/binaries/zufe-typst-aarch64-apple-darwin'), ['compile', '--root', root, '--ignore-system-fonts', '--font-path', resolve('.cache/fonts'), '--input', 'desktop-map=true', join(root, 'main.typ'), join(root, `${name}-{0p}.svg`)], { encoding: 'utf8', env: { ...process.env, TYPST_ZUFE_COMPAT: '1', SOURCE_DATE_EPOCH: '0' } });
      expect(svg.status, svg.stderr).toBe(0);
      const layout = JSON.parse(readFileSync(join(root, `${name}.json`), 'utf8')) as GlyphLayout & { introspection: { label: string; number: string }[] };
      // Text extraction alone misses the regression: zero-width table clips
      // still contain glyphs in PDF/layout, but the entire table is invisible.
      for (const id of ['table-one', 'table-merged']) {
        const file = `chapters/${body.id}.typ`, source = generated.files[file];
        const start = source.indexOf('cells: (', source.indexOf(`#desktop-block("${id}")`));
        const end = source.indexOf(')), kind: table', start);
        const from = Buffer.byteLength(source.slice(0, start)), to = Buffer.byteLength(source.slice(0, end));
        const rows = layout.pages.flatMap((page, index) => page.glyphs.filter(glyph => glyph.blockId === id && glyph.source?.file === file && glyph.source.start >= from && glyph.source.start < to).map(glyph => ({ ...glyph, page: index + 1 })));
        expect(rows.length).toBeGreaterThan(10);
        for (const page of new Set(rows.map(glyph => glyph.page))) {
          const svgFile = join(root, `${name}-${String(page).padStart(String(layout.pages.length).length, '0')}.svg`);
          const document = new DOMParser().parseFromString(readFileSync(svgFile, 'utf8'), 'image/svg+xml');
          const clips = [...document.querySelectorAll('g[clip-path]')].map(group => {
            const clipId = /url\(#([^)]*)\)/.exec(group.getAttribute('clip-path')!)![1];
            const path = document.getElementById(clipId)!.querySelector('path')!.getAttribute('d')!;
            const width = Number(/h\s+([\d.]+)/.exec(path)?.[1] ?? 0), height = Number(/v\s+([\d.]+)/.exec(path)?.[1] ?? 0);
            let x = 0, y = 0;
            for (let parent: Element | null = group; parent; parent = parent.parentElement) {
              const offset = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(parent.getAttribute('transform') ?? '');
              if (offset) { x += Number(offset[1]); y += Number(offset[2]); }
            }
            return { x, y, width, height };
          });
          expect(clips.length).toBeGreaterThan(0);
          expect(clips.every(clip => clip.width > 0 && clip.height > 0)).toBe(true);
          const pageRows = rows.filter(glyph => glyph.page === page);
          expect(clips.some(clip => pageRows.every(glyph => glyph.x >= clip.x - 0.5 && glyph.x + glyph.width <= clip.x + clip.width + 0.5 && glyph.y >= clip.y - 0.5 && glyph.y + glyph.height <= clip.y + clip.height + 0.5))).toBe(true);
        }
      }
      return { layout, generated };
    };
    const first = compile('before');
    expect(first.layout.introspection).toEqual(expect.arrayContaining([
      { label: 'fig:image-one', number: '1.1' }, { label: 'fig:image-two', number: '1.2' },
      { label: 'tbl:table-one', number: '1.1' }, { label: 'eq:equation-one', number: '1.1' },
    ]));
    const cells = mapPageGlyphs(first.layout, first.generated.sourceMap).filter(glyph => glyph.blockId === 'table-one');
    expect(cells.length).toBeGreaterThan(0);
    expect(new Set(cells.map(glyph => `${glyph.from}:${glyph.to}`)).size).toBe(1);
    expect(cells.every(glyph => glyph.to - glyph.from === 1)).toBe(true);
    image.caption = '更新后的实验结果';
    table.content.content![0].content!.forEach((cell, index) => { cell.attrs = { ...cell.attrs, colwidth: [80 + index * 20] }; });
    const moved = body.content.content!.splice(2, 1)[0]; second.content.content!.push(moved);
    const updated = compile('after');
    expect(updated.layout.introspection).toContainEqual({ label: 'fig:image-two', number: '2.1' });
    const joined = Object.values(updated.generated.files).join('\n');
    expect(joined.match(/更新后的实验结果/g)).toHaveLength(2);
    expect(joined).toContain('columns: (60pt, 75pt, 90pt,)');
    expect(joined).toContain('#ref(label("fig:image-two"))');
  }, 30_000);
});
// @vitest-environment happy-dom
