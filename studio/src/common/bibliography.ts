import type { Issue, Target } from './protocol';

export interface BibEntry extends Target {
  type: string;
  fields: Record<string, string>;
  start: number;
  end: number;
  keyAt: number;
  line: number;
  workTitle?: string;
}

// Keep each BibTeX entry verbatim. Decode fields only for display and preview matching.
function fieldEnd(source: string, start: number, entry = false): number {
  const left = source[start];
  if (left !== '{' && left !== '(' && left !== '"') {
    const token = /^[^,\s})#]+/.exec(source.slice(start));
    return start + (token?.[0].length ?? 0);
  }
  const stack = [left === '(' ? ')' : left === '{' ? '}' : '"'];
  for (let i = start + 1; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (entry && stack.length === 1 && c === '%') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return i + 1;
    } else if (c === '{') stack.push('}');
    else if (c === '"' && entry && stack.length === 1 && left !== '"') stack.push('"');
  }
  return -1;
}

// Walk one field at a time. A title or note can itself contain commas,
// nested braces, equals signs or text that looks like another field.
function fields(body: string, key: string, report: (message: string, offset: number) => void) {
  const out: Record<string, string> = Object.create(null);
  const name = /([\w.:-]+)\s*/y;
  const space = /(?:\s+|%[^\r\n]*)*/y;
  let pos = body.indexOf(',') + 1;
  function skip() {
    space.lastIndex = pos;
    space.exec(body);
    pos = space.lastIndex;
  }
  function problem(message: string) {
    report('文献 @' + key + ' ' + message, body.slice(0, pos).split('\n').length - 1);
  }
  skip();
  while (pos < body.length) {
    name.lastIndex = pos;
    const field = name.exec(body)?.[1].toLowerCase();
    if (!field) {
      problem('的字段格式有误，请使用英文逗号分隔各项。');
      break;
    }
    if (Object.hasOwn(out, field)) problem('重复填写了 ' + field + '，请只保留一项。');
    pos = name.lastIndex;
    if (body[pos] !== '=') {
      problem('的 ' + field + ' 后缺少等号，例如 ' + field + ' = {内容}。');
      break;
    }
    let value = '';
    do {
      pos++;
      skip();
      const end = fieldEnd(body, pos);
      if (end <= pos) {
        problem('的 ' + field + ' 缺少字段值。请用花括号包住内容。');
        return out;
      }
      const part = body.slice(pos, end);
      value += part.replace(/^"|"$/g, '').replace(/[{}]/g, '');
      pos = end;
      skip();
    } while (body[pos] === '#');
    out[field] = value.replace(/\s+/g, ' ').trim();
    if (pos === body.length) break;
    if (body[pos] !== ',') {
      problem('的 ' + field + ' 后缺少英文逗号，请用逗号分隔字段。');
      break;
    }
    pos++;
    skip();
  }
  return out;
}

export function bibEntries(bib: string, issues: Issue[] = []): BibEntry[] {
  const entries: BibEntry[] = [];
  const pattern = /%[^\r\n]*|@([a-zA-Z][\w-]*)\s*([{(])|^[\t ]*((?:＠|@(?![a-zA-Z][\w-]*\s*[{(]))[^\r\n]*)/gm;
  let match;
  let previous = 0,
    line = 1;
  while ((match = pattern.exec(bib))) {
    if (!match[1] && !match[3]) continue;
    const start = match.index;
    line += bib.slice(previous, start).split('\n').length - 1;
    previous = start;
    const problem = (message: string, offset = 0) =>
      issues.push({ path: 'references.bib', line: line + offset, message, severity: 'error' });
    if (match[3]) {
      problem('请使用英文符号和完整的 BibTeX 条目，例如 @book{key, title = {书名}}。');
      continue;
    }
    const end = fieldEnd(bib, pattern.lastIndex - 1, true);
    if (end < 0) {
      problem('这条文献缺少配对的括号或引号。');
      break;
    }
    const bodyStart = pattern.lastIndex;
    const body = bib.slice(bodyStart, end - 1);
    pattern.lastIndex = end;
    if (/^(?:comment|string|preamble)$/i.test(match[1])) continue;
    const key = /^\s*([^\s,，{}()=]+)\s*,/.exec(body)?.[1];
    if (!key) {
      problem('请在左括号后填写文献引用键和逗号。');
      continue;
    }
    const data = fields(body, key, problem);
    const title = [data.title || key, data.author || data.editor, data.year || data.date]
      .filter(Boolean)
      .join(' · ');
    const keyAt = bodyStart + body.indexOf(key);
    entries.push({
      kind: 'bib',
      key,
      title,
      line,
      start,
      end,
      keyAt,
      workTitle: data.title,
      type: match[1].toLowerCase(),
      fields: data,
    });
  }
  return entries;
}

export function bibTargets(bib: string, issues: Issue[]): Target[] {
  return bibEntries(bib, issues).map(({ kind, key, title, line }) => ({ kind, key, title, line }));
}

export function mergeBib(current: string, incoming: string): { bib: string; added: number; skipped: number } {
  const issues: Issue[] = [];
  const entries = bibEntries(incoming, issues);
  if (issues.length) throw new Error('第 ' + issues[0].line + ' 行，' + issues[0].message);
  if (!entries.length) throw new Error('未找到文献，请粘贴完整的 BibTeX 条目。');
  const seen = new Set(bibEntries(current).map((entry) => entry.key));
  let kept = '',
    previous = 0,
    added = 0;
  for (const { key, start, end } of entries) {
    if (seen.has(key)) {
      kept += incoming.slice(previous, start);
      previous = end;
    } else {
      seen.add(key);
      added++;
    }
  }
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  const separator =
    !current || /\n\s*\n$/.test(current) ? '' : current.endsWith('\n') ? newline : newline.repeat(2);
  // Omit only the duplicates. The new entries may rely on a shared @string.
  const text = (kept + incoming.slice(previous)).trim();
  const bib = added ? current + separator + text + newline : current;
  return { bib, added, skipped: entries.length - added };
}

export function deleteBib(bib: string, key: string): string {
  const entry = bibEntries(bib).find((item) => item.key === key);
  if (!entry) return bib;
  return bib.slice(0, entry.start) + bib.slice(entry.end).replace(/^(?:\r?\n){1,2}/, '');
}
