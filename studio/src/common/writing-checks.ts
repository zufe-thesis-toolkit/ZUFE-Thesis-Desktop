import { templateHides } from './document';
import { proseLines } from './images';
import { hideHeadingLabels, inlineLiteral, manuscriptNames, type ManuscriptNames } from './names';
import type { Issue, Paper, Target } from './protocol';

// Run after conversion, on what the student sees. A library placement may
// expand into dozens of Typst lines and native labels can be much longer
// than their visible names. These hints never rewrite text or block saving.
type Warn = (message: string, offset: number, length?: number, pending?: string) => void;
const protectedText = new RegExp(inlineLiteral.source, 'gu');
const mask = (s: string) => '\0'.repeat(s.length);
const groupExample = '多篇文献请用英文分号和空格分隔，例如 [@a; @b]。';

function references(row: string, names: ManuscriptNames, warn: Warn) {
  if (!row.includes('@')) return row;
  // Do not diagnose punctuation inside a resource name as part of the syntax.
  let text = '',
    start = 0;
  for (const hit of names.mentions(row)) {
    if (hit.block && !names.isResource(hit.key)) {
      warn(
        '章节和文献只能引用编号。请去掉花括号，保留 @' + names.displayName(hit.key) + '。',
        hit.from - 1,
        hit.to - hit.from + 2,
      );
    }
    text += row.slice(start, hit.from + 1) + 'a'.repeat(hit.to - hit.from - 1);
    start = hit.to;
  }
  text += row.slice(start);
  for (const m of text.matchAll(/[｛{][ \t]*@[ \t]*[^{}｛｝@\n]*[｝}]?|@{2,}|@[\p{L}\p{N}_.:-]*[｝}]?/gu)) {
    const mark = m[0];
    const offset = m.index;
    if (/[｛｝]/.test(mark)) warn('插入资源时请使用英文花括号，例如 {@研究流程}。', offset, mark.length);
    else if (mark.startsWith('{')) {
      const body = mark.slice(mark.indexOf('@') + 1).replace(/}$/, '');
      if (!body.trim()) warn('请在 @ 后选择要插入的资源。', offset, mark.length, '');
      else if (!mark.endsWith('}'))
        warn(
          '插入资源的标记缺少右花括号 }，例如 {@研究流程}。',
          offset,
          mark.length,
          row.slice(offset + 2, offset + mark.length),
        );
      else if (!mark.startsWith('{@') || body.trim() !== body)
        warn('请去掉花括号内多余的空格，例如 {@研究流程}。', offset, mark.length);
      else if (text[offset - 1] === '{' || text[offset + mark.length] === '}')
        warn('插入资源只需一对花括号，例如 {@研究流程}。', offset, mark.length);
    } else if (mark.startsWith('@@')) warn('引用名称前只需一个 @。', offset, mark.length);
    else if (mark.endsWith('}'))
      warn('这里多了右花括号。引用编号用 @名称，插入资源用 {@名称}。', offset, mark.length);
    else if (mark === '@' && !/[@\0]/.test(text[offset - 1] ?? '')) {
      const gap = /^[ \t]+[\p{L}\p{N}]/u.test(text.slice(offset + 1));
      warn(
        gap ? '@ 和名称之间不能有空格，请紧接着输入名称。' : '请在 @ 后选择引用。要显示符号本身，可输入 \\@。',
        offset,
        1,
        '',
      );
    }
  }
  for (const m of text.matchAll(/\[[ \t]*@[^[\]]*\]?/gu)) {
    const group = m[0];
    // Styled spans and link labels may be ordinary prose starting with @.
    if (text.startsWith('{.', m.index + group.length) || text.startsWith('(', m.index + group.length)) continue;
    if (!group.endsWith(']')) warn('文献引用缺少右方括号 ]，例如 [@a; @b]。', m.index, group.length);
    else if (!/^\[@[\p{L}\p{N}_.:-]+(?:\s*;\s*@[\p{L}\p{N}_.:-]+)*\]$/u.test(group))
      warn(groupExample, m.index, group.length);
  }
  return text;
}

function markup(text: string, warn: Warn) {
  const check = (pattern: RegExp, message: string) => {
    const m = pattern.exec(text);
    if (m) warn(message, m.index, m[0].length);
  };
  check(/＠/, '引用请使用英文 @。');
  check(/＄/, '公式请使用英文 $，例如 $x^2$。');
  check(/＊{2}/, '加粗请使用英文星号，例如 **重点**。');
  check(/`/, '行内代码缺少配对的反引号，例如 `print(x)`。');
  check(/^\[\^[^[\]\n]*\](?:[ \t]*：|:(?=\S|\s*$))/, '脚注定义请使用英文冒号，后面留一个空格，例如 [^1]: 说明。');
  check(/\[\^(?:\]|\s+[^[\]]*\]|[^[\]]*$)/, '请检查脚注标记，例如 [^1]。');
  check(/\^\[(?:\s*\]|[^[\]]*$)/, '行内脚注请写成 ^[注释内容]。');
  check(/(?<!!)\[[^[\]\n]+\]\((?!\0+\))[^)\n]*\)?/, '链接请写成 [文字](https://网址)，网址中不能有空格。');
  check(
    /\]\{\.(?!(?:songti|kaishu|fangsong|heiti|lishu|noindent)\})[^}]*\}?/,
    '请检查文字样式名称和右花括号，例如 [文字]{.heiti}。',
  );
  const pairs = (pattern: RegExp, message: string) => {
    let open: RegExpMatchArray | undefined;
    for (const m of text.matchAll(pattern)) open = open ? undefined : m;
    if (open) warn(message, open.index!, open[0].length);
  };
  if (!/^\s*\*{3,}\s*$/.test(text)) pairs(/(?<!\*)\*{2}(?!\*)/g, '加粗需要成对的双星号，例如 **重点**。');
  pairs(/(?<!~)~~(?!~)/g, '删除线需要成对的双波浪号，例如 ~~删去~~。');
  // Keep note syntax, closed superscripts/subscripts and ranges like 1~5
  // out of the heuristic. Plain carets and tildes are also valid prose.
  const rest = text.replace(/\^\[[^[\]]*\]|\[\^[^[\]]*\]|\^(?:\\ |[^\s^])+\^|(?<!~)~(?:\\ |[^\s~])+~(?!~)/g, mask);
  const sup = /(?<=[a-zA-Z0-9])\^(?![\[\s])/u.exec(rest);
  const sub = /(?<=[a-zA-Z])~(?=\d)/u.exec(rest);
  if (sup) warn('上标末尾也需要 ^，例如 m^2^。数学公式可写成 $x^2$。', sup.index);
  if (sub) warn('下标末尾也需要 ~，例如 H~2~O。', sub.index);
}

function checkChapter(value: string, names: ManuscriptNames, emit: (line: number) => Warn) {
  let level = 1;
  proseLines(value.split(/\r?\n/), (row, index) => {
    if (!/[#＃`＠@$＄~＊*^\[]/.test(row)) return;
    const warn = emit(index + 1);
    const title = /^( {0,3})([#＃]+)(.*)$/.exec(row);
    if (title) {
      const [, indent, prefix, rest] = title;
      const size = prefix.length;
      if (prefix.includes('＃')) warn('小节标题请用英文 #，例如 ## 研究方法。', indent.length, size);
      else if (!rest) warn('请在标题标记后留一个空格并填写标题。', indent.length, size);
      else if (!/^[ \t]/.test(rest)) {
        if (size > 1 || /^[\p{Script=Han}]/u.test(rest))
          warn('标题标记后需要一个空格，例如 ## 研究方法。', indent.length, size);
      } else if (rest.trim() && size >= 2 && size <= 6) {
        if (size > level + 1)
          warn(
            '此处跳过了上级标题。请先补充上级标题，或改用 ' + '#'.repeat(level + 1) + '。',
            indent.length,
            size,
          );
        level = size;
      }
    }
    const text = row.replace(protectedText, (token) =>
      token.startsWith('](') ? '](' + mask(token.slice(2, -1)) + ')' : mask(token),
    );
    markup(references(text, names, warn), warn);
  });
}

export function writingIssues(paper: Paper, targets: Target[], existing: Issue[]): Issue[] {
  const names = manuscriptNames(paper, targets);
  const lines = new Map<string, string[]>();
  const hidden = new Map(paper.chapters.filter((c) => templateHides(paper.info, c.kind)).map((c) => [c.id, c]));
  // Never serialize a half-typed expression into an empty block. If saving
  // requires fixing it, explain how to get back to the protected original.
  const issues = existing
    .filter((i) => !i.chapterId || !hidden.has(i.chapterId) || i.severity === 'error')
    .map((issue) => {
      if (!issue.chapterId) return issue;
      const protectedPart = hidden.get(issue.chapterId);
      if (protectedPart)
        return {
          ...issue,
          message:
            '「' + protectedPart.title + '」已隐藏。请恢复原来的论文类型和匿名稿设置后修改。' + issue.message,
        };
      const key = issue.missingReference;
      const message =
        key && names.isResource(key)
          ? '尚未在正文中插入“' +
            names.displayName(key) +
            '”。请先用 {@' +
            names.displayName(key) +
            '} 放入资源，再引用编号。'
          : names.display(issue.message.replace(/引用键 (\S+) 重复/, '引用 @$1 重复'));
      return { ...issue, message };
    });
  for (const chapter of paper.chapters) {
    if (chapter.readonly || hidden.has(chapter.id)) continue;
    const value = hideHeadingLabels(names.display(chapter.text));
    if (value.includes('@')) lines.set(chapter.id, value.split(/\r?\n/));
    checkChapter(value, names, (line) => (message, offset, length = 1, pending) => {
      issues.push({
        chapterId: chapter.id,
        path: chapter.path,
        line,
        column: offset + 1,
        endColumn: offset + 1 + length,
        severity: 'warning',
        message,
        ...(pending !== undefined && { missingReference: pending }),
      });
    });
  }
  // Translate only real failed lookups. Ignore matching snippets in code
  // to keep the marker and the jump anchored to the same visible reference.
  const searched = new Map<string, { text: string; next: number }>();
  for (const issue of issues) {
    if (issue.severity !== 'error' || !issue.line || !issue.chapterId || !issue.missingReference) continue;
    const row = lines.get(issue.chapterId)?.[issue.line - 1];
    if (!row) continue;
    const key = names.displayName(issue.missingReference);
    // Missing references are emitted in source order. Mask literals once
    // per affected line, and point each repeated key at its own occurrence.
    const id = issue.chapterId + '\0' + issue.line;
    let line = searched.get(id);
    if (!line) {
      line = { text: row.replace(protectedText, mask), next: 0 };
      searched.set(id, line);
    }
    const needle = '@' + key;
    let at = line.text.indexOf(needle, line.next);
    if (at < 0 && line.next) at = line.text.indexOf(needle);
    if (at < 0) continue;
    line.next = at + needle.length;
    issue.column = at + 1;
    issue.endColumn = at + 2 + key.length;
    issue.missingReference = key;
  }
  return issues;
}
