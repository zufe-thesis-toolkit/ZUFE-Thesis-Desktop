import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createProject, normalizeDocument } from '../thesis/model';
import { generateMappedProject, generateProject } from '../thesis/serialize';
import { glyphCaret, hitGlyph, mapPageGlyphs } from './page-geometry';
import type { GlyphLayout } from './layout-types';

const fixtures: string[] = [];
afterAll(() => fixtures.forEach(path => rmSync(path, { recursive: true, force: true })));
describe.skipIf(process.env.ZUFE_NATIVE_TEST !== '1')('native keyword input', () => {
  for (const variant of ['wrapped', 'blank', 'unicode']) it(`maps ${variant} keywords without editable prefixes or output changes`, () => {
    const empty = variant === 'blank';
    const project = createProject();
    project.info.title = '摘要输入验证';
    project.info.titleEn = 'Abstract input verification';
    project.info.keywordsCn = empty ? [] : variant === 'unicode' ? ['数字经济😀', '重复内容'] : ['数字经济', '论文编辑', '重复内容'];
    project.info.keywordsEn = empty ? [] : variant === 'unicode' ? ['café research', '心理学😀'] : ['digital economy', 'repeated repeated', 'long keywords wrap safely '.repeat(5).trim()];
    for (const kind of ['abstract-cn', 'abstract-en']) {
      project.sections.find(section => section.kind === kind)!.content = normalizeDocument({ type: 'doc', content: [
        { type: 'paragraph', attrs: { id: kind }, content: [{ type: 'text', text: kind === 'abstract-cn' ? '摘要正文。' : 'Abstract content.' }] },
      ] });
    }
    const generated = generateMappedProject(project);
    expect(generated.files).toEqual(generateProject(project));
    const root = mkdtempSync(join(tmpdir(), 'zufe-keywords-native-')); fixtures.push(root);
    cpSync(resolve('resources/template'), root, { recursive: true });
    for (const [file, content] of Object.entries(generated.files)) {
      const path = join(root, file); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, content);
    }
    const compile = (mapped: boolean) => {
      const result = spawnSync(resolve('src-tauri/binaries/zufe-typst-aarch64-apple-darwin'), ['compile', '--root', root, '--ignore-system-fonts', '--font-path', resolve('.cache/fonts'), '--input', `desktop-map=${mapped}`, '--zufe-layout', join(root, `${mapped}.json`), join(root, 'main.typ'), join(root, `${mapped}-{0p}.svg`)], { encoding: 'utf8', env: { ...process.env, TYPST_ZUFE_COMPAT: '1', SOURCE_DATE_EPOCH: '0' } });
      expect(result.status, result.stderr).toBe(0);
      return JSON.parse(readFileSync(join(root, `${mapped}.json`), 'utf8')) as GlyphLayout;
    };
    const layout = compile(true), exported = compile(false);
    expect(layout.pages.length).toBe(exported.pages.length);
    layout.pages.forEach(page => {
      const number = String(page.number).padStart(String(layout.pages.length).length, '0');
      const preview = readFileSync(join(root, `true-${number}.svg`), 'utf8');
      const exported = readFileSync(join(root, `false-${number}.svg`), 'utf8');
      expect(preview === exported, `preview/export page ${number}`).toBe(true);
    });
    const mapped = mapPageGlyphs(layout, generated.sourceMap);
    for (const [id, text] of [['keywords-cn', project.info.keywordsCn.join('；')], ['keywords-en', project.info.keywordsEn.join('; ')]]) {
      if (empty) {
        const caret = layout.anchors.find(anchor => anchor['zufe-editor'] === `field:${id}` && anchor.role === 'caret');
        expect(caret, id).toBeDefined(); expect(Number(caret!.height)).toBeGreaterThan(0);
        const label = layout.pages.flatMap(page => page.glyphs).filter(glyph => glyph.field?.id === `${id}-label`);
        expect(label.length, `${id} label`).toBeGreaterThan(0);
        expect(Number(caret!.x)).toBeGreaterThanOrEqual(Math.max(...label.map(glyph => glyph.baselineX + glyph.advanceX)) - .01);
      } else {
        const field = mapped.filter(glyph => glyph.blockId === `field:${id}`);
        expect(field.length, id).toBeGreaterThan(0);
        for (const glyph of field) {
          expect(text.slice(glyph.from, glyph.to), `${id} ${glyph.text} ${glyph.from}`).toBe(glyph.text);
          const hit = hitGlyph(field, glyph.page, glyph.x + glyph.width * .2, glyph.y + glyph.height / 2)!;
          expect(hit.position).toBe(glyph.from);
          expect(glyphCaret(field, glyph.from)?.y).toBeCloseTo(glyph.y, 3);
        }
        expect(field[0].from).toBe(0);
        if (id === 'keywords-en' && variant === 'wrapped') expect(new Set(field.map(glyph => glyph.y.toFixed(1))).size).toBeGreaterThan(1);
      }
    }
  }, 30_000);
});
