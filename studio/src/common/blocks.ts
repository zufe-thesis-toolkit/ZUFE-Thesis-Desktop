import { fenceAt } from './code-blocks';
import { nativeMath } from './equations';
import { proseLines, replaceReferences } from './images';
import { explicitKeys, provisionalLabel } from './markdown';
import type { BlockUse, Chapter, Files, Issue, Paper, ThesisBlock } from './protocol';

const file = 'assets/zufe-blocks.json';
const format = 'zufe-blocks-v1';
type Kind = ThesisBlock['kind'];
type Bindings = Record<string, string>;

export interface BlockCatalog {
  blocks: ThesisBlock[];
  bindings: Bindings;
  implicit?: Bindings;
  inserted: string[];
  invalid?: boolean;
}

export function checkedBlock(block: ThesisBlock): ThesisBlock {
  if (!block || !['equation', 'code'].includes(block.kind)) throw new Error('请选择公式或代码。');
  const equation = block.kind === 'equation';
  if (
    typeof block.key !== 'string' ||
    !(equation ? /^eq-[\p{L}\p{N}_.:-]+$/u : /^lst-[\p{L}\p{N}_.:-]+$/u).test(block.key)
  )
    throw new Error('资源标识无效。');
  if (typeof block.name !== 'string' || !block.name.trim() || /[\r\n]/.test(block.name))
    throw new Error('请填写单行名称。');
  if (typeof block.source !== 'string' || !block.source.trim())
    throw new Error(equation ? '请填写公式。' : '请填写代码。');
  const result: ThesisBlock = {
    kind: block.kind,
    key: block.key,
    name: block.name.trim(),
    source: block.source.replace(/\r\n?/g, '\n'),
  };
  if (equation) {
    result.source = result.source.trim();
    if (!validEquation(result.source)) throw new Error('请检查 LaTeX 公式的命令、上下标和括号。');
  } else if (block.language) {
    if (!/^[a-zA-Z0-9_+#.-]+$/.test(block.language)) throw new Error('请检查代码语言。');
    result.language = block.language;
  }
  return result;
}

function validEquation(source: string) {
  if (!source.trim() || /(?<!\\)\$|[_^]\s*$/u.test(source)) return false;
  let braces = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\') {
      i++;
      continue;
    }
    if (source[i] === '{') braces++;
    if (source[i] === '}' && --braces < 0) return false;
  }
  if (braces !== 0) return false;
  try {
    nativeMath(source);
    return true;
  } catch {
    return false;
  }
}

export function readBlocks(files: Files): BlockCatalog {
  const empty: BlockCatalog = { blocks: [], bindings: {}, inserted: [] };
  if (!Object.hasOwn(files, file)) return empty;
  try {
    const parsed = JSON.parse(files[file]);
    if (parsed?.format !== format || !Array.isArray(parsed.blocks)) throw new Error();
    const blocks: ThesisBlock[] = parsed.blocks.map(checkedBlock);
    const unique = new Set(blocks.map((b) => b.key));
    if (unique.size !== blocks.length) throw new Error();
    const bindings: Bindings = {};
    for (const [id, key] of Object.entries(parsed.bindings ?? {})) {
      if (
        typeof key !== 'string' ||
        !unique.has(key) ||
        !/^(eq|lst)-[\p{L}\p{N}_.:-]+$/u.test(id) ||
        id.split('-')[0] !== key.split('-')[0]
      )
        throw new Error();
      bindings[id] = key;
    }
    const implicit: Bindings = {};
    for (const [id, key] of Object.entries(parsed.implicit ?? {})) {
      if (
        !/^(eq|lst)-[a-z0-9-]+$/.test(id) ||
        typeof key !== 'string' ||
        id.split('-')[0] !== key.split('-')[0] ||
        !unique.has(key)
      )
        throw new Error();
      implicit[id] = key;
    }
    return { blocks, bindings, implicit: parsed.implicit ? implicit : undefined, inserted: [] };
  } catch {
    return { ...empty, invalid: true };
  }
}

interface Literal {
  kind: Kind;
  source: string;
  language?: string;
  caption?: string;
  key?: string;
  end: number;
}

/** Skip whole fences and display equations, even when incomplete. Never
 * interpret snippets inside code or raw Typst as user-authored blocks. */
function scan(lines: string[], visit: (block: Literal, start: number) => void) {
  for (let i = 0; i < lines.length; i++) {
    const code = fenceAt(lines, i);
    if (code) {
      const end = code.endLine - 1;
      if (
        !code.native &&
        end < lines.length &&
        code.text.trim() &&
        !code.text.includes(code.fence) &&
        /^[A-Za-z0-9_+#.-]*$/.test(code.language) &&
        (!code.key || code.key.startsWith('lst-'))
      ) {
        visit(
          {
            kind: 'code',
            source: code.text,
            language: code.language || undefined,
            key: code.key,
            caption: code.title,
            end,
          },
          i,
        );
      }
      i = end;
      continue;
    }
    if (!lines[i].trimStart().startsWith('$$')) continue;
    let end = i;
    if (!lines[i].trimStart().slice(2).includes('$$')) {
      do {
        end++;
      } while (end < lines.length && !lines[end].includes('$$'));
    }
    const text = lines
      .slice(i, end + 1)
      .join('\n')
      .trim();
    const match = /^\$\$([\s\S]*?)\$\$\s*(?:\{#(eq-[\p{L}\p{N}_.:-]+)\})?$/u.exec(text);
    if (match && validEquation(match[1]))
      visit({ kind: 'equation', source: match[1].trim(), key: match[2], end }, i);
    i = end;
  }
}

// Stop short of hiding a syntactically unfinished expression during typing.
// Mixed interval delimiters such as [0,1) are valid mathematics.
function completeEquation(source: string) {
  if (/[+=*/_-]\s*$/.test(source)) return false;
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\') {
      i++;
      continue;
    }
    if (source[i] === '(' || source[i] === '[') depth++;
    if ((source[i] === ')' || source[i] === ']') && --depth < 0) return false;
  }
  return depth === 0;
}

function sameSource(block: ThesisBlock, literal: Literal) {
  return (
    block.kind === literal.kind &&
    (block.language ?? 'text') === (literal.language ?? 'text') &&
    (block.source === literal.source ||
      (block.kind === 'equation' && nativeMath(block.source) === nativeMath(literal.source)))
  );
}

function uniqueName(kind: Kind, blocks: ThesisBlock[], caption?: string) {
  const base = caption?.trim() || (kind === 'code' ? '代码' : '公式');
  const used = new Set(blocks.map((b) => b.name));
  if (caption && !used.has(base)) return base;
  let n = 1;
  while (used.has(base + n)) n++;
  return base + n;
}

export function projectBlocks(
  chapter: Chapter,
  catalog: BlockCatalog,
  reserved: Set<string>,
  importing = true,
  automatic?: (kind: Kind, identity: string, original: string) => string,
): Chapter {
  if (chapter.readonly || (!chapter.text.includes('$$') && !chapter.text.includes('```'))) return chapter;
  const lines = chapter.text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const uses: BlockUse[] = [];
  const offsets = new Map<number, number>();
  let from = 0;
  function copy(until: number) {
    while (from < until) {
      offsets.set(from + 1, out.length + 1);
      out.push(lines[from++]);
    }
  }
  scan(lines, (literal, i) => {
    const { kind, key, source, language, caption, end } = literal;
    if (!importing && kind === 'equation' && !completeEquation(source)) return;
    if (!importing && key && catalog.blocks.some((b) => b.key === key)) return;
    const original = lines.slice(i, end + 1).join('\n');
    const label =
      key ??
      automatic?.(kind, caption || source, original) ??
      provisionalLabel(chapter.path, kind, caption || source, reserved);
    let blockKey = key ? (catalog.bindings[label] ?? label) : label;
    let block = catalog.blocks.find((b) => b.key === blockKey);
    if (block && catalog.inserted.includes(blockKey) && !sameSource(block, literal)) {
      if (label === blockKey || catalog.blocks.some((b) => b.key === label)) return;
      blockKey = label;
      block = undefined;
    }
    if (!block) {
      block = {
        kind,
        key: blockKey,
        name: uniqueName(kind, catalog.blocks, caption),
        source,
        ...(language && { language }),
      };
      catalog.blocks.push(block);
    } else if (!sameSource(block, literal)) {
      block.source = source;
      if (language) block.language = language;
      else delete block.language;
    }
    catalog.inserted.push(blockKey);
    copy(i);
    out.push('{@' + blockKey + '}');
    uses.push({ line: out.length, blockKey, key, caption, original });
    from = end + 1;
  });
  if (!uses.length) return chapter;
  copy(lines.length);
  const adjust = <T extends { line: number }>(use: T) => ({ ...use, line: offsets.get(use.line) ?? use.line });
  uses.push(...(chapter.blockUses ?? []).map(adjust));
  uses.sort((a, b) => a.line - b.line);
  return {
    ...chapter,
    text: out.join('\n'),
    blockUses: uses,
    figures: chapter.figures?.map(adjust),
    tableUses: chapter.tableUses?.map(adjust),
  };
}

export function foldBlocks(paper: Paper, chapterId: string): Paper {
  const index = paper.chapters.findIndex((c) => c.id === chapterId);
  const original = paper.chapters[index];
  if (!original || (!original.text.includes('$$') && !original.text.includes('```'))) return paper;
  const blocks = [...(paper.blocks ?? [])];
  const reserved = new Set([...blocks.map((b) => b.key), ...explicitKeys(original.text)]);
  const folded = projectBlocks(original, { blocks, bindings: {}, inserted: [] }, reserved, false);
  if (original === folded) return paper;
  const chapters = paper.chapters.slice();
  chapters[index] = folded;
  return { ...paper, blocks, chapters };
}

function render(block: ThesisBlock, use: BlockUse, label: string) {
  if (use.original) {
    let same = false;
    scan(use.original.split('\n'), (literal) => {
      same = literal.key === use.key && literal.caption === use.caption && sameSource(block, literal);
    });
    if (same) return use.original;
  }
  if (block.kind === 'equation') return '$$' + block.source + '$$ {#' + label + '}';
  const size = [...block.source.matchAll(/`+/g)].reduce((n, m) => Math.max(n, m[0].length + 1), 3);
  const fence = '`'.repeat(size);
  return [
    fence + (block.language ?? 'text'),
    block.source,
    fence,
    ': ' + (use.caption ?? block.name) + ' {#' + label + '}',
  ].join('\n');
}

export function expandBlocks(
  chapter: Chapter,
  blocks: ThesisBlock[],
  occupied: Set<string>,
  map: number[],
  cited: Set<string>,
) {
  const uses: BlockUse[] = [];
  if (!blocks.length || chapter.readonly || !/{@(eq|lst)-/.test(chapter.text)) return { chapter, map, uses };
  const lines = chapter.text.split('\n');
  const index = new Map(blocks.map((b) => ['{@' + b.key + '}', b]));
  const occurrences = new Map<number, ThesisBlock>();
  const available = [...(chapter.blockUses ?? [])];
  const counts = new Map<string, number>();
  const visible = (i: number) => map[i] ?? i + 1;
  proseLines(lines, (row, i) => {
    const block = index.get(row.trim());
    if (!block) return;
    occurrences.set(i, block);
    counts.set(block.key, (counts.get(block.key) ?? 0) + 1);
  });
  for (const use of available) counts.set(use.blockKey, (counts.get(use.blockKey) ?? 0) - 1);
  const matched = new Map<number, BlockUse>();
  for (const exact of [true, false]) {
    for (const [i, block] of occurrences) {
      if (matched.has(i) || (exact && !counts.get(block.key))) continue;
      const j = available.findIndex((u) => u.blockKey === block.key && (!exact || u.line === visible(i)));
      if (j >= 0) matched.set(i, available.splice(j, 1)[0]);
    }
  }
  const expanded: string[] = [];
  const mapping: number[] = [];
  for (const [i, row] of lines.entries()) {
    const block = occurrences.get(i);
    const line = visible(i);
    if (!block) {
      expanded.push(row);
      mapping.push(line);
      continue;
    }
    const found = matched.get(i);
    let key = found?.key;
    if (!found) {
      key = block.key;
      for (let n = 2; occupied.has(key); n++) key = block.key + '-' + n;
      occupied.add(key);
    }
    const use: BlockUse = found
      ? { ...found, line }
      : { line, blockKey: block.key, key, caption: block.kind === 'code' ? block.name : undefined };
    if (block.kind === 'code' && !use.caption && cited.has(key ?? block.key)) {
      use.caption = block.name;
      use.key = key ?? block.key;
    }
    uses.push(use);
    for (const part of render(block, use, use.key ?? block.key).split('\n')) {
      expanded.push(part);
      mapping.push(line);
    }
  }
  return { chapter: { ...chapter, text: expanded.join('\n') }, map: mapping, uses };
}

export function blockBindings(uses: BlockUse[]): Bindings {
  return Object.fromEntries(uses.filter((u) => u.key && u.key !== u.blockKey).map((u) => [u.key!, u.blockKey]));
}

export function persistBlocks(
  files: Files,
  blocks: ThesisBlock[],
  original: BlockCatalog | undefined,
  uses: BlockUse[],
  implicit: Bindings,
  issues: Issue[],
  materialize = false,
) {
  original ??= readBlocks(files);
  const bindings = blockBindings(uses);
  const changed =
    (materialize && blocks.length > 0 && !Object.hasOwn(files, file)) ||
    JSON.stringify(blocks) !== JSON.stringify(original.blocks) ||
    JSON.stringify(bindings) !== JSON.stringify(original.bindings) ||
    JSON.stringify(implicit) !== JSON.stringify(original.implicit ?? {}) ||
    original.inserted.some((key) => !uses.some((u) => u.blockKey === key)) ||
    (!Object.hasOwn(files, file) &&
      uses.some((u) => {
        if (!u.original || !u.caption) return false;
        const original = fenceAt(u.original.split('\n'), 0);
        return original?.title !== u.caption;
      }));
  if (!changed) return;
  if (original.invalid) {
    issues.push({ severity: 'error', path: file, message: '资源库文件无法识别，请先备份并修复 ' + file + '。' });
    return;
  }
  const saved = { format, blocks, bindings, implicit };
  files[file] = JSON.stringify(saved, null, 2) + '\n';
}

export function updateBlockReferences(paper: Paper, old: string, next: string): Paper {
  return {
    ...paper,
    chapters: paper.chapters.map((c) =>
      c.blockUses
        ? {
            ...c,
            blockUses: c.blockUses.map((u) => {
              if (!u.caption?.includes('@' + old)) return u;
              const lines = [u.caption];
              replaceReferences(lines, old, next);
              return { ...u, caption: lines[0] };
            }),
          }
        : c,
    ),
  };
}
