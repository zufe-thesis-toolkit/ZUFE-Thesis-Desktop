import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createProject, normalizeDocument, createResource } from '../thesis/model';
import { generateMappedProject } from '../thesis/serialize';
import { glyphCaret, hitGlyph, mapPageGlyphs } from './page-geometry';
import type { GlyphLayout } from './layout-types';

const enabled = process.env.ZUFE_NATIVE_TEST === '1';
const fixtures: string[] = [];
afterAll(() => fixtures.forEach(path => rmSync(path, { recursive: true, force: true })));
describe.skipIf(!enabled)('actual compiler to page input coordinates', () => {
  it('joins repeated CJK, Latin, cover fields, marked text and atomic table placements by identity, preserving line hits', () => {
    const project = createProject();
    Object.assign(project.info, { title: '光标坐标验证', author: '测试作者', studentId: '202600001', supervisor: '指导教师', department: '学院', major: '金融学', dateCn: '2026年11月' });
    const tableResource = { ...createResource('table'), name: '重复内容表格', caption: '重复内容', content: { type: 'table', attrs: { headerRows: 0 }, content: [{ type: 'tableRow', content: ['重复中文', '重复中文'].map(text => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) }] } };
    project.resources.push(tableResource);
    const body = project.sections.find(section => section.kind === 'body')!;
    body.content = normalizeDocument({ type: 'doc', content: [
      { type: 'heading', attrs: { id: 'heading', level: 1 }, content: [{ type: 'text', text: '输入机制' }] },
      { type: 'paragraph', attrs: { id: 'paragraph' }, content: [{ type: 'text', text: '中文重复【页面编辑验收】中文 English repeated repeated。'.repeat(10) }, { type: 'text', text: '粗体中文', marks: [{ type: 'bold' }] }] },
      { type: 'resourceBlock', attrs: { id: 'table', resourceId: tableResource.id } },
    ] });
    const generated = generateMappedProject(project);
    const root = mkdtempSync(join(tmpdir(), 'zufe-page-native-')); fixtures.push(root);
    cpSync(resolve('resources/template'), root, { recursive: true });
    for (const [file, content] of Object.entries(generated.files)) {
      const path = join(root, file); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, content);
    }
    const result = spawnSync(resolve('src-tauri/binaries/zufe-typst-aarch64-apple-darwin'), ['compile', '--root', root, '--ignore-system-fonts', '--font-path', resolve('.cache/fonts'), '--input', 'desktop-map=true', '--zufe-layout', join(root, 'layout.json'), join(root, 'main.typ'), join(root, 'page-{0p}.svg')], { encoding: 'utf8', env: { ...process.env, TYPST_ZUFE_COMPAT: '1', SOURCE_DATE_EPOCH: '0' } });
    expect(result.status, result.stderr).toBe(0);
    const layout: GlyphLayout = JSON.parse(readFileSync(join(root, 'layout.json'), 'utf8'));
    const mapped = mapPageGlyphs(layout, generated.sourceMap);
    for (const field of ['title', 'author', 'student-id', 'supervisor', 'department', 'major', 'date']) {
      const glyphs = mapped.filter(glyph => glyph.blockId === `field:${field}`);
      expect(glyphs.length, `cover ${field}`).toBeGreaterThan(0);
      expect(glyphs[0].from, `cover ${field} excludes fixed labels`).toBe(0);
      expect(new Set(glyphs.map(glyph => glyph.from)).size, field).toBeGreaterThan(1);
    }
    expect(mapped.filter(glyph => glyph.blockId === 'heading' && glyph.text === '输')).toHaveLength(1);
    const paragraph = mapped.filter(glyph => glyph.blockId === 'paragraph');
    for (const glyph of paragraph) {
      const source = glyph.source;
      if (source?.kind === 'text') expect(Buffer.from(generated.files[source.file]).subarray(source.start, source.end).toString(), `source mismatch for ${glyph.text}`).toBe(glyph.text);
    }
    const rowYs = [...new Set(paragraph.map(glyph => Math.round(glyph.baselineY)))];
    expect(rowYs.length).toBeGreaterThan(2);
    const second = paragraph.find(glyph => Math.round(glyph.baselineY) === rowYs[1])!;
    const hit = hitGlyph(paragraph, second.page, second.x + second.width * .2, second.y + second.height / 2)!;
    expect(hit.position).toBe(second.from);
    expect(glyphCaret(paragraph, hit.position)?.y).toBeCloseTo(second.y, 4);
    const chinese = paragraph.filter(glyph => glyph.text === '中');
    expect(chinese.length).toBeGreaterThan(10);
    expect(new Set(chinese.map(glyph => glyph.from)).size).toBe(chinese.length);
    const table = mapped.filter(glyph => glyph.blockId === 'table' && glyph.text === '重');
    expect(table.length).toBeGreaterThanOrEqual(2); expect(new Set(table.map(glyph => glyph.from)).size).toBe(1);
    expect(table.every(glyph => glyph.to - glyph.from === 1)).toBe(true);
    // Every visible plain character in the main paragraph must have a distinct,
    // addressable range; missing glyphs would make clicks drift after the gap.
    const sourceChars = generated.sourceMap.filter(entry => entry.blockId === 'paragraph');
    const covered = new Set(paragraph.flatMap(glyph => sourceChars.filter(entry => entry.from >= glyph.from && entry.to <= glyph.to).map(entry => entry.from)));
    const missing = sourceChars.filter(entry => !covered.has(entry.from)).map(entry => Buffer.from(generated.files[entry.file]).subarray(entry.start, entry.end).toString());
    expect(missing.filter(text => text.trim()), `unmapped: ${missing.join('')}`).toEqual([]);
  }, 20_000);
});
