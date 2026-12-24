import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blank, foldBlocks, readPaper, writePaper } from '../studio/src/common/document';
import { manuscriptNames } from '../studio/src/common/names';
import { writingIssues } from '../studio/src/common/writing-checks';
import type { Paper } from '../studio/src/common/protocol';

const intro = 'article/introduction.typ';
const source = { ...blank({}), 'references.bib': '@book{a, title={第一本}}\n@article{b, title={第二本}}' };
const body = (p: Paper) => p.chapters.find((c) => c.path === intro)!;
function check(input: string, paper = readPaper(source)) {
  const chapter = body(paper);
  chapter.text = input;
  const { files, issues, references } = writePaper(paper);
  const all = writingIssues(paper, references, issues);
  assert.equal(chapter.text, input, '检查不能改写输入');
  return {
    all,
    files,
    warnings: all.filter((i) => i.severity === 'warning'),
    errors: all.filter((i) => i.severity === 'error'),
  };
}

const commonTypos = [
  ['##读书报告', /空格/],
  ['```not a language\nprint(1)\n```', /语言名称/],
  ['### 直接跳级', /跳过/],
  ['## 正常标题\n#### 跳级', /跳过/],
  ['＃＃ 一级标题', /英文 #/],
  ['##', /填写标题/],
  ['本期**销售额', /加粗/],
  ['过去一度~~上升', /删除线/],
  ['一些＊ ＊ 符号和＊＊重点＊＊。', /英文星号/],
  ['代码 `example', /反引号/],
  ['按照 x^2 计算。', /上标/],
  ['H~2O', /下标/],
  ['m^', /上标/],
  ['公式 ＄x＄。', /英文 \$/],
  ['文字^[尚无结尾', /行内脚注/],
  ['文字^[]', /行内脚注/],
  ['文字[^]', /脚注标记/],
  ['文字[^ note]', /脚注标记/],
  ['文字[^test', /脚注标记/],
  ['[^1]：中文冒号', /英文冒号/],
  ['[^2]:少了空格', /空格/],
  ['[^3]:', /冒号/],
  ['[网站](www.zufe.edu.cn)', /链接/],
  ['[网址](https://example.org', /链接/],
  ['[网址](https://example.org/a b)', /链接/],
  ['[段落]{.hetii}', /样式/],
  ['[段落]{.songti', /样式/],
  ['[站点](https://example.com/@news)还有 **未完成', /加粗/],
  ['参见 ＠a。', /英文 @/],
  ['参见 @ a。', /@ 和名称/],
  ['参见 @', /选择引用/],
  ['@@a', /一个 @/],
  ['{@}', /选择要插入/],
  ['{@a', /右花括号/],
  ['@a}', /右花括号/],
  ['{ @a}', /多余的空格/],
  ['{@ a}', /多余的空格/],
  ['{@a }', /多余的空格/],
  ['｛@a｝', /英文花括号/],
  ['{@a｝', /英文花括号/],
  ['{{@a}}', /一对花括号/],
  ['{@a}', /去掉花括号/],
  ['{@sec-introduction}', /去掉花括号/],
  ['[@a, @b]', /英文分号/],
  ['[@a； @b]', /英文分号/],
  ['[@a @b]', /英文分号/],
  ['[@a; @b', /右方括号/],
  ['[@a; b]', /英文分号/],
] as const;
for (const [input, hint] of commonTypos)
  test('show the mistake in the editor · ' + input, () => {
    const prefix = '其他章节的说明。\r\n\r\n';
    const { warnings } = check(prefix + input);
    const issue = warnings.find((i) => hint.test(i.message));
    assert.ok(issue, JSON.stringify(warnings));
    assert.equal(issue.chapterId, intro);
    assert.equal(issue.line, input.startsWith('## 正常标题') ? 4 : 3);
    assert.ok(issue.column! >= 1 && issue.endColumn! > issue.column!);
    assert.ok(issue.endColumn! <= input.split('\n')[issue.line - 3].length + 1);
  });

for (const input of [
  '## 章内标题\n\n### 下一层标题\n\n## 第二节',
  '## **排版规范** {#sec-test}',
  '普通 # 号与 C# 不是标题。#2024',
  '邮件 alice.b+tag@zufe.edu.cn，网址 https://example.org/@a?text=x^3。',
  '代码 `**标题` 或 `x^2` 与 `@`。',
  '```js\n##没空格\n@@ @a @ b $x ** ^[未完成\n```',
  '````python\n```\n##文字 @@a\n````',
  '```{=typst}\n#let a = "##标题 ＠"\n#box[**]\n```',
  '行内公式 $x_1^2+\\frac{1}{2}$；美元 \\$12。',
  '$$\n\\sum_{i=1}^n x_i\n$$',
  'H~2~O 与 m^2^，还有 x^n^、1~5 和 3 * 4。',
  '离子 $H^+$ 与 $Cl^-$。',
  'A^multiple\\ words^，H~x\\ y~ 以及 ~~作废~~。',
  '文章有一个说明^[脚注]，还有注释[^1]。\n\n[^1]: 内容含 **粗体** 和 $x^2$。',
  '**加粗** 与 *斜体* 及 _斜体_。',
  '我们 @a所述。参见（@b）和 [@a; @b]。',
  '[@a] 与 [@a; @b] 均可使用。',
  '[@a 与正文的定义对应。]{.noindent}',
  '[@a 与 @b 两篇研究]{.heiti}',
  '[@a 相关资料](https://www.zufe.edu.cn) 参见 @b。',
  '[校网](https://www.zufe.edu.cn) 参见 @a。',
  '[文字]{.songti} [段落]{.noindent} [黑体]{.heiti}',
  '[校网](https://www.zufe.edu.cn) 和 [网站](http://example.org/@me)。',
  '请写成 \\@ 或 \\*\\*，\\`符号。按键 \\#。',
  '1. 列表\n* 无序列表\n- 再列一项',
  '| 说明 | 均值 |\n| --- | --- |\n| 甲 | 12.5 |\n: 测量结果',
  '![图](assets/plot.png){width=80%}{#fig-plot}',
])
  test('keep valid input quiet · ' + input.slice(0, 35), () => {
    assert.deepEqual(check(input).all, []);
  });

for (const [input, hint] of [
  ['$x^$', /上下标/],
  ['$$x($$', /括号/],
  ['$x)$', /括号/],
  ['$x_$', /上下标/],
  ['$x_{i$', /花括号/],
  ['$x} + y$', /花括号/],
  ['$\\frac{a}$', /分子和分母/],
  ['$\\unknownName{x}$', /无法识别.*unknownName/],
  ['$$ $$', /不能为空/],
  ['$ $', /不能为空/],
  ['$$x', /以 \$\$ 结束/],
  ['未闭合 $x', /一对 \$/],
  ['正文 $$x$$ 结束', /另起一段/],
  ['```python\nprint(1)', /代码块缺少结尾/],
  ['| A | B |\n| --- | --- |\n| 一 |', /列数/],
  ['![](assets/logo.png){width=200%}', /1% 到 100%/],
  ['# 错误标题', /一级标题/],
  ['####### 过深', /六个/],
  ['这儿少了空格@a', /空格/],
  ['@a@b', /空格/],
  ['[@a;@b]', /空格/],
  ['这里 @unlisted。', /找不到 @unlisted/],
  ['无定义[^missing]', /找不到脚注/],
  ['[^only]: 未引用', /没有使用脚注/],
  ['::: algorithm\n输入：样本\n1. 统计', /单独一行/],
] as const)
  test('give a repair hint and protect saved bytes · ' + input, () => {
    const { files, errors } = check('正常段落。\n\n' + input);
    assert.ok(
      errors.some((i) => i.line === 3 && hint.test(i.message)),
      JSON.stringify(errors),
    );
    assert.deepEqual(files, source);
  });

for (const formula of ['x+', 'x=', 'x^{ }'])
  test('keep unfinished formula visible · ' + formula, () => {
    const paper = readPaper(source);
    const draft = '$$' + formula + '$$';
    const { warnings, files } = check(draft, paper);
    assert.match(warnings[0].message, /公式|上下标/);
    assert.equal(foldBlocks(paper, intro), paper);
    assert.ok(!body(readPaper(files)).text.includes('{@eq-'), body(readPaper(files)).text);
    assert.ok(!body(readPaper(files)).text.includes('undefined'));
  });
test('check the visible offset after emoji, hidden IDs, multiple labels and an escaped example', () => {
  const paper = readPaper(source);
  paper.imageReferences = { 'assets/小 图.png': 'workflow' };
  const input = '{@fig-workflow}\n\n😀 结果见 @fig-workflow，`**` 后 **未闭合。';
  const { warnings, errors } = check(input, paper);
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1);
  const line = manuscriptNames(paper).display(input).split('\n')[2];
  assert.equal(warnings[0].column, line.lastIndexOf('**') + 1);
  assert.equal(warnings[0].endColumn, warnings[0].column! + 2);
});
test('an unplaced figure number points to the student facing insertion syntax', () => {
  const paper = readPaper(source);
  paper.imageReferences = { 'assets/研究流程.png': 'workflow' };
  const { errors } = check('见 @fig-workflow。', paper);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /\{@研究流程\}/);
  assert.doesNotMatch(errors[0].message, /fig-workflow/);
});
test('incomplete markup stays editable and correcting it clears all warnings', () => {
  const paper = readPaper(source);
  const incomplete = check('##小节\n\n正在**输入。', paper);
  assert.deepEqual(incomplete.errors, []);
  assert.equal(incomplete.warnings.length, 2);
  assert.notEqual(incomplete.files[intro], source[intro]);
  const repaired = check('## 小节\n\n正在**输入**。', paper);
  assert.deepEqual(repaired.all, []);
});

test('never mark literal spelling inside managed code, identifiers or formulas as prose', () => {
  const p = readPaper(source);
  p.blocks = [
    { kind: 'code', key: 'lst-code', name: 'foo ** 版本', language: 'python', source: '##标题\n@a@\n**\n＃＃' },
  ];
  const { all } = check('{@lst-code}\n\n见 @lst-code。', p);
  assert.deepEqual(all, []);
  const math = check('区间 $[0,1)$ 与分数 $\\frac{a}{b}$。');
  assert.deepEqual(math.all, []);
});

test('missing references point past quoted examples and emoji to the actual text', () => {
  const text = '😀 `@absent`，见 @absent。';
  const { errors } = check(text);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].column, text.lastIndexOf('@absent') + 1);
  assert.equal(errors[0].endColumn, text.length);
});
test('pasting long padding and unmatched delimiters cannot swallow the following title or its line number', () => {
  const draft = ['## ' + ' '.repeat(20000) + '标题', '['.repeat(20000), '##忘记空格'].join('\n');
  const { warnings } = check(draft);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].line, 3);
});
test('typing and backspacing from either end of incomplete student inputs preserves the last good file', () => {
  const p = readPaper(source);
  for (const example of [
    '## 小节\n\n**归纳**与 _斜体_，引用 [@a; @b]。',
    '引用 @a，注释[^note]。\n\n[^note]: 脚注内容',
    '公式 $H^+$ 与 $\\sqrt{x}$。\n\n$$\\frac{1}{2}$$',
    '```python\nprint("@ @ 在这里应当只是字符串")\n```',
    '图示 ![示意图](assets/测试图.jpg){width=80%}',
    '[@a 提到的公式 $a+b$。]{.noindent}',
    '| 名称 | 人数 |\n|---|---|\n| 甲 | 16 |\n: 受访者',
    '[主页](https://example.com/abc) 以及 a@zufe.edu.cn',
    '语法 ＠ ＄ ＃｛@a｝ ＊ \\$ 丶 \\* ^~[ ^]^ 👩‍🎓',
  ]) {
    for (let i = 0; i <= example.length; i++) {
      for (const partial of [example.slice(0, i), example.slice(i)]) {
        const { errors, files, all } = check(partial, p);
        if (errors.length) assert.deepEqual(files, source);
        for (const item of all) {
          assert.ok(item.message.length);
          if (item.column !== undefined) assert.ok(item.column >= 1 && item.endColumn! > item.column);
        }
      }
    }
  }
});

test('each repeated unresolved reference has its own location after protected code and emoji', () => {
  const row = '先看 `@missing` 📕，再看 @missing 和 @other，最后看 @missing。';
  const { errors } = check(row);
  assert.deepEqual(
    errors.map((e) => e.column),
    [row.indexOf('@missing 和') + 1, row.indexOf('@other') + 1, row.lastIndexOf('@missing') + 1],
  );
  const repeated = check('参见 @absent。'.repeat(1500)).errors;
  assert.equal(repeated.length, 1500);
  assert.equal(repeated.at(-1)?.column, 1499 * '参见 @absent。'.length + 4);
});
