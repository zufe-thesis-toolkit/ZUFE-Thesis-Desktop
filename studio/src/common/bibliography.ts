import type { Issue, Target } from './protocol';

interface Entry extends Target {
  start: number;
  end: number;
  keyAt: number;
  workTitle?: string;
}

// Keep each BibTeX entry verbatim. Decode fields only for display and preview matching.
function fieldEnd(source: string, start: number): number {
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
    if (c === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return i + 1;
    } else if (c === '{') stack.push('}');
    else if (c === '"' && stack.length === 1 && left !== '"') stack.push('"');
  }
  return -1;
}

function fields(body: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  const pattern = /([\w-]+)\s*=\s*/g;
  let match;
  while ((match = pattern.exec(body))) {
    const start = pattern.lastIndex;
    const end = fieldEnd(body, start);
    if (end <= start) break;
    const value = body.slice(start, end);
    out[match[1].toLowerCase()] = value.replace(/^"|"$/g, '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
    pattern.lastIndex = end;
  }
  return out;
}

export function bibEntries(bib: string, issues: Issue[] = []): Entry[] {
  const entries: Entry[] = [];
  const pattern = /%[^\r\n]*|@([a-zA-Z][\w-]*)\s*([{(])/g;
  let match;
  let previous = 0,
    line = 1;
  while ((match = pattern.exec(bib))) {
    if (!match[1]) continue;
    const start = match.index;
    line += bib.slice(previous, start).split('\n').length - 1;
    previous = start;
    const end = fieldEnd(bib, pattern.lastIndex - 1);
    const problem = (message: string) => issues.push({ path: 'references.bib', line, message, severity: 'error' });
    if (end < 0) {
      problem('这条文献缺少配对的括号或引号。');
      break;
    }
    const bodyStart = pattern.lastIndex;
    const body = bib.slice(bodyStart, end - 1);
    pattern.lastIndex = end;
    if (/^(?:comment|string|preamble)$/i.test(match[1])) continue;
    const key = /^\s*([^\s,{}()]+)\s*,/.exec(body)?.[1];
    if (!key) {
      problem('请在左括号后填写文献引用键和逗号。');
      continue;
    }
    const data = fields(body.slice(body.indexOf(',') + 1));
    const title = [data.title ?? key, data.author ?? data.editor, data.year ?? data.date]
      .filter(Boolean)
      .join(' · ');
    const keyAt = bodyStart + body.indexOf(key);
    entries.push({ kind: 'bib', key, title, line, start, end, keyAt, workTitle: data.title });
  }
  return entries;
}

export function bibTargets(bib: string, issues: Issue[]): Target[] {
  return bibEntries(bib, issues).map(({ kind, key, title, line }) => ({ kind, key, title, line }));
}

export function mergeBib(current: string, incoming: string): { bib: string; added: number; skipped: number } {
  const issues: Issue[] = [];
  const entries = bibEntries(incoming, issues);
  if (issues.length) throw new Error(issues[0].message);
  if (!entries.length) throw new Error('未找到文献，请粘贴完整的 BibTeX 条目。');
  const seen = new Set(bibEntries(current).map((entry) => entry.key));
  const additions: string[] = [];
  for (const { key, start, end } of entries) {
    if (seen.has(key)) continue;
    seen.add(key);
    additions.push(incoming.slice(start, end));
  }
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  const separator =
    !current || /\n\s*\n$/.test(current) ? '' : current.endsWith('\n') ? newline : newline.repeat(2);
  // Unfiltered imports also retain the caller's comments, @string and @preamble.
  const text = entries.length === additions.length ? incoming.trim() : additions.join(newline.repeat(2));
  const bib = additions.length ? current + separator + text + newline : current;
  return { bib, added: additions.length, skipped: entries.length - additions.length };
}

export function deleteBib(bib: string, key: string): string {
  const entry = bibEntries(bib).find((item) => item.key === key);
  if (!entry) return bib;
  return bib.slice(0, entry.start) + bib.slice(entry.end).replace(/^(?:\r?\n){1,2}/, '');
}
