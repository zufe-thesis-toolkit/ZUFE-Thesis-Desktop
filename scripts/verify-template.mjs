#!/usr/bin/env node
/** Exercise the vendored template and prove instrumentation is nonprinting. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temporary = mkdtempSync(resolve(tmpdir(), 'zufe-template-'));
const compiler = process.env.TYPST_BIN || 'typst';
// Explicit acceptance fonts must win over a same-named system installation.
// Typst otherwise searches system fonts before --font-path.
const fontArgs = process.env.ZUFE_FONT_PATH ? ['--ignore-system-fonts', '--font-path', process.env.ZUFE_FONT_PATH] : [];
const environment = { ...process.env, TYPST_ZUFE_COMPAT: '1', SOURCE_DATE_EPOCH: '0' };
function run(args, expectSuccess = true) {
  const result = spawnSync(compiler, args, { cwd: temporary, encoding: 'utf8', env: environment });
  if (result.error) throw result.error;
  if (expectSuccess) assert.equal(result.status, 0, result.stderr);
  else assert.notEqual(result.status, 0, 'Invalid table unexpectedly compiled');
  return result;
}
const paragraph = '中文段落用于验证编辑定位不会改变原始断行，包含 English words 和数字 123。'.repeat(16);
const main = `#import ".zufe/lib.typ": thesis, abstract-cn, abstract-en, thesis-appendix, thesis-conclusion, acknowledgements
#import ".zufe/desktop.typ": desktop-block, desktop-table
#show: thesis.with(info: (title: "桌面编辑器验证", title-en: "Desktop Editor Verification", author: "测试作者", student-id: "202600001", supervisor: "测试导师", department: "学院", major: "专业", class: "班级", date: "2026-11-16", keywords-cn: ("编辑", "排版"), keywords-en: ("Editing", "Typesetting")), references: read("references.bib", encoding: none))
#abstract-cn[#desktop-block("abstract")[中文摘要文本。]]
#abstract-en[#desktop-block("abstract-en")[An English abstract.]]
#desktop-block("heading")[= 编辑验证 <sec:test>]

#desktop-block("paragraph")[${paragraph}]

#desktop-block("paragraph-two")[${paragraph}]

#desktop-block("table")[#figure(desktop-table(columns: 3, header-rows: 1, cells: (
  (x: 0, y: 0, colspan: 2, body: [合并标题]), (x: 2, y: 0, body: [数值]),
  (x: 0, y: 1, rowspan: 2, body: [类别]), (x: 1, y: 1, body: [A]), (x: 2, y: 1, body: [10]),
  (x: 1, y: 2, body: [B]), (x: 2, y: 2, body: [20]),
)), kind: table, caption: [合并单元格]) <tbl:test>]

#desktop-block("equation")[$ x^2 + y^2 = z^2 $ <eq:test>]

#desktop-block("references")[参见 @tbl:test 和 @eq:test；文献 @sample。]

#thesis-conclusion[#desktop-block("conclusion")[验证结论。]]
#thesis-appendix(title: [补充材料])[#desktop-block("appendix")[附录内容。]]
#acknowledgements[#desktop-block("ack")[感谢参与测试。]]
`;

try {
  if (process.env.ZUFE_FONT_PATH) {
    const families = new Set(run(['fonts', ...fontArgs]).stdout.trim().split(/\r?\n/));
    for (const family of ['Times New Roman', 'SimSun', 'SimHei', 'KaiTi', 'FangSong', 'LiSu', 'Latin Modern Mono 12', 'Latin Modern Mono 9', 'Latin Modern Math', 'ZUFE Native Math']) {
      assert(families.has(family), `Acceptance font directory is missing ${family}`);
    }
  }
  cpSync(resolve(root, 'resources/template'), temporary, { recursive: true });
  writeFileSync(resolve(temporary, 'main.typ'), main);
  writeFileSync(resolve(temporary, 'references.bib'), '@book{sample, title={Example}, author={Smith, John}, year={2020}, publisher={Example Press}}\n');
  const compileArgs = ['compile', '--root', temporary, ...fontArgs];
  run([...compileArgs, '--input', 'desktop-map=false', 'main.typ', 'plain-{p}.svg']);
  run([...compileArgs, '--input', 'desktop-map=true', 'main.typ', 'mapped-{p}.svg']);
  const plainPages = readdirSync(temporary).filter(name => /^plain-\d+\.svg$/.test(name));
  const mappedPages = readdirSync(temporary).filter(name => /^mapped-\d+\.svg$/.test(name));
  assert.equal(mappedPages.length, plainPages.length, 'Mapping changed the page count');
  for (const name of plainPages) {
    assert.equal(readFileSync(resolve(temporary, name), 'utf8'),
      readFileSync(resolve(temporary, name.replace('plain-', 'mapped-')), 'utf8'),
      `Mapping changed rendered output on ${name}`);
  }
  const query = 'query(metadata).filter(it => type(it.value) == dictionary and "zufe-editor" in it.value).map(it => (..it.value, position: it.location().position()))';
  const anchors = JSON.parse(run(['eval', '--root', temporary, ...fontArgs, '--input', 'desktop-map=true', '--in', 'main.typ', query]).stdout);
  for (const id of ['abstract', 'heading', 'paragraph', 'table', 'equation', 'appendix']) {
    assert(anchors.some(a => a['zufe-editor'] === id && a.role === 'start'), `Missing start: ${id}`);
    assert(anchors.some(a => a['zufe-editor'] === id && a.role === 'end'), `Missing end: ${id}`);
  }
  assert(anchors.every(a => a.position.page > 0));
  for (const name of ['title', 'author', 'supervisor', 'student-id']) {
    const start = anchors.find(a => a['zufe-editor'] === `field:${name}` && a.role === 'start');
    const end = anchors.find(a => a['zufe-editor'] === `field:${name}` && a.role === 'end');
    assert(start && end && start.position.page === 1 && end.position.page === 1, `Missing cover field: ${name}`);
    assert(parseFloat(end.position.x) > parseFloat(start.position.x), `Invalid cover width: ${name}`);
  }
  assert(anchors.some(start => start.role === 'start' && anchors.some(end =>
    end['zufe-editor'] === start['zufe-editor'] && end.role === 'end' && end.position.page > start.position.page)),
    'Fixture must exercise a block spanning multiple pages');
  const variants = [['bachelor', '0'], ['bachelor', '1'], ['bachelor', '2'], ['master', '0'], ['doctor', '0']];
  for (const [degree, style] of variants) {
    for (const anonymous of ['false', 'true']) {
      run([...compileArgs, '--input', `degree=${degree}`, '--input', `report-style=${style}`,
        '--input', `anonymous=${anonymous}`, 'main.typ', `${degree}-${style}-${anonymous}.pdf`]);
    }
  }
  const invalidCases = [
    '(x:0,y:0,colspan:2,body:[A]),(x:1,y:0,body:[B])',
    '(x:0,y:0,rowspan:2,body:[A]),(x:1,y:0,body:[B]),(x:1,y:1,body:[C])',
  ];
  for (const cells of invalidCases) {
    writeFileSync(resolve(temporary, 'invalid.typ'), `#import ".zufe/desktop.typ": desktop-table\n#desktop-table(columns:2,header-rows:1,cells:(${cells},))`);
    run([...compileArgs, 'invalid.typ', 'invalid.pdf'], false);
  }
  const longCells = ['(x:0,y:0,colspan:2,body:[Grouped header])', '(x:2,y:0,body:[Value])'];
  for (let y = 1; y < 61; y += 2) {
    longCells.push(`(x:0,y:${y},rowspan:2,body:[Group ${y}])`,
      `(x:1,y:${y},body:[A ${y}])`, `(x:2,y:${y},body:[${y}])`,
      `(x:1,y:${y + 1},body:[B ${y}])`, `(x:2,y:${y + 1},body:[${y + 1}])`);
  }
  writeFileSync(resolve(temporary, 'long-table.typ'), `#import ".zufe/desktop.typ": desktop-table\n#set page(width:150mm,height:100mm)\n#desktop-table(columns:3,header-rows:1,cells:(${longCells.join(',')},))`);
  run([...compileArgs, 'long-table.typ', 'long-table-{p}.svg']);
  const tablePages = readdirSync(temporary).filter(name => /^long-table-\d+\.svg$/.test(name));
  assert(tablePages.length > 1, 'Long merged table must span pages');
  const tablePrelude = '#import ".zufe/lib.typ": thesis-table\n#import ".zufe/desktop.typ": desktop-table\n#set page(width:150mm,height:auto)\n';
  writeFileSync(resolve(temporary, 'old-table.typ'), tablePrelude + '#thesis-table(columns:2,[Header A],[Header B],[A],[1],[B],[2])');
  writeFileSync(resolve(temporary, 'new-table.typ'), tablePrelude + '#desktop-table(columns:2,header-rows:1,cells:((x:0,y:0,body:[Header A]),(x:1,y:0,body:[Header B]),(x:0,y:1,body:[A]),(x:1,y:1,body:[1]),(x:0,y:2,body:[B]),(x:1,y:2,body:[2])))');
  run([...compileArgs, 'old-table.typ', 'old-table.svg']);
  run([...compileArgs, 'new-table.typ', 'new-table.svg']);
  assert.equal(readFileSync(resolve(temporary, 'old-table.svg'), 'utf8'),
    readFileSync(resolve(temporary, 'new-table.svg'), 'utf8'), 'Ordinary table diverged from upstream layout');
  console.log(`Template checks passed: ${plainPages.length} identical SVG pages, ${anchors.length} anchors, 10 PDF variants, 2 invalid merge cases, ${tablePages.length}-page merged table, original table parity.`);
  console.log(`Compiler: ${run(['--version']).stdout.trim()}`);
  if (process.env.ZUFE_FONT_PATH) console.log(`Acceptance fonts: ${process.env.ZUFE_FONT_PATH} (system font discovery disabled)`);
  if (!process.env.ZUFE_FONT_PATH) console.log('Font-specific baseline acceptance requires ZUFE_FONT_PATH with the approved fonts.');
} finally {
  if (process.env.KEEP_TEMPLATE_FIXTURE) console.log(`Fixture kept: ${temporary}`);
  else rmSync(temporary, { recursive: true, force: true });
}
