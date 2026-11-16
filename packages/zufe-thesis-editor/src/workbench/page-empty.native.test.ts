import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createProject, normalizeDocument, type Project } from '../thesis/model';
import { generateMappedProject } from '../thesis/serialize';
import { mapPageGlyphs } from './page-geometry';
import type { GlyphLayout } from './layout-types';

const roots: string[] = [];
afterAll(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));
function compile(project: Project, instrumented = true) {
  const root = mkdtempSync(join(tmpdir(), 'zufe-empty-')); roots.push(root);
  cpSync(resolve('resources/template'), root, { recursive: true });
  const generated = generateMappedProject(project);
  for (const [file, content] of Object.entries(generated.files)) {
    const path = join(root, file); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, content);
  }
  const result = spawnSync(resolve('src-tauri/binaries/zufe-typst-aarch64-apple-darwin'), ['compile', '--root', root, '--ignore-system-fonts', '--font-path', resolve('.cache/fonts'), '--input', `desktop-map=${instrumented}`, '--zufe-layout', join(root, 'layout.json'), join(root, 'main.typ'), join(root, 'page-{0p}.svg')], { encoding: 'utf8', env: { ...process.env, TYPST_ZUFE_COMPAT: '1', SOURCE_DATE_EPOCH: '0' } });
  expect(result.status, result.stderr).toBe(0);
  const layout: GlyphLayout = JSON.parse(readFileSync(join(root, 'layout.json'), 'utf8'));
  return { layout, glyphs: mapPageGlyphs(layout, generated.sourceMap), pages: readdirSync(root).filter(name => name.endsWith('.svg')).sort().map(name => readFileSync(join(root, name), 'utf8')) };
}
function paragraph(id: string, text = '') { return { type: 'paragraph', attrs: { id }, content: text ? [{ type: 'text', text }] : [] }; }

describe.skipIf(process.env.ZUFE_NATIVE_TEST !== '1')('real empty paragraph layout', () => {
  it('reserves consecutive body and abstract rows with exact native caret metrics, including export', () => {
    const project = createProject();
    for (const kind of ['body', 'abstract-cn', 'abstract-en']) {
      project.sections.find(section => section.kind === kind)!.content = normalizeDocument({ type: 'doc', content: [
        paragraph(`${kind}-before`, kind === 'abstract-en' ? 'Text.' : '国'),
        paragraph(`${kind}-empty1`), paragraph(`${kind}-empty2`),
        paragraph(`${kind}-after`, kind === 'abstract-en' ? 'Text.' : '国'),
      ] });
    }
    const mapped = compile(project), output = compile(project, false);
    expect(mapped.pages).toEqual(output.pages);
    for (const kind of ['body', 'abstract-cn', 'abstract-en']) {
      const before = mapped.glyphs.find(glyph => glyph.blockId === `${kind}-before`)!;
      const after = mapped.glyphs.find(glyph => glyph.blockId === `${kind}-after`)!;
      const empty = [1, 2].map(index => mapped.layout.anchors.find(anchor => anchor['zufe-editor'] === `${kind}-empty${index}` && anchor.role === 'caret')!);
      expect(empty[0], kind).toBeTruthy(); expect(empty[1], kind).toBeTruthy();
      expect(Number(empty[1].y) - Number(empty[0].y), kind).toBeCloseTo(22.032, 4);
      expect(after.y - Number(empty[1].y), kind).toBeCloseTo(22.032, 4);
      expect(Number(empty[0].y) - before.y, kind).toBeCloseTo(22.032, 4);
      expect(Number(empty[0].height), kind).toBeCloseTo(after.height, 4);
      expect(Number(empty[0].x), kind).toBeCloseTo(after.x, 2);
    }
  }, 20000);

  it('keeps the fixed abstract prefix and empty caret on the same line before and after typing', () => {
    const project = createProject();
    for (const kind of ['abstract-cn', 'abstract-en']) {
      project.sections.find(section => section.kind === kind)!.content = normalizeDocument({ type: 'doc', content: [paragraph(`${kind}-first`)] });
    }
    const blank = compile(project);
    for (const kind of ['abstract-cn', 'abstract-en']) {
      project.sections.find(section => section.kind === kind)!.content = normalizeDocument({ type: 'doc', content: [paragraph(`${kind}-first`, kind === 'abstract-en' ? 'Text.' : '国')] });
    }
    const typed = compile(project);
    for (const kind of ['abstract-cn', 'abstract-en']) {
      const caret = blank.layout.anchors.find(anchor => anchor['zufe-editor'] === `${kind}-first` && anchor.role === 'caret')!;
      const first = typed.glyphs.find(glyph => glyph.blockId === `${kind}-first`)!;
      expect(caret, kind).toBeTruthy();
      expect(Number(caret.x), kind).toBeCloseTo(first.x, 2);
      expect(Number(caret.y), kind).toBeCloseTo(first.y, 4);
      expect(Number(caret.height), kind).toBeCloseTo(first.height, 4);
    }
  }, 20000);
});
