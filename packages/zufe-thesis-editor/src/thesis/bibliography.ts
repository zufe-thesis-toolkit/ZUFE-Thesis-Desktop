import { newId, type BibliographyEntry } from './model';

/** A small, balanced BibTeX scanner, including strings and concatenation.
 * Unsupported expressions fail visibly rather than silently losing fields.
 */
export function parseBibTeX(source: string): BibliographyEntry[] {
  let at = 0;
  const result: BibliographyEntry[] = [];
  const keys = new Set<string>();
  const macros = new Map<string, string>([
    ['jan', 'January'], ['feb', 'February'], ['mar', 'March'], ['apr', 'April'], ['may', 'May'], ['jun', 'June'],
    ['jul', 'July'], ['aug', 'August'], ['sep', 'September'], ['oct', 'October'], ['nov', 'November'], ['dec', 'December'],
  ]);
  function fail(message: string): never { throw new Error(`BibTeX 第 ${source.slice(0, at).split('\n').length} 行：${message}`); }
  function skip(): void {
    while (at < source.length) {
      if (/\s/.test(source[at])) { at++; continue; }
      if (source[at] === '%') { while (at < source.length && source[at] !== '\n') at++; continue; }
      break;
    }
  }
  function identifier(): string {
    skip(); const start = at;
    while (at < source.length && /[a-zA-Z0-9_:-]/.test(source[at])) at++;
    if (at === start) fail('需要字段名称或条目类型');
    return source.slice(start, at);
  }
  function expect(char: string): void { skip(); if (source[at] !== char) fail(`需要 ${char}`); at++; }
  // Separate implementation avoids treating braces inside quoted TeX groups as quote delimiters.
  function balancedValue(): string {
    expect('{'); const start = at; let depth = 1;
    while (at < source.length) {
      const char = source[at++];
      if (char === '\\') { if (at < source.length) at++; continue; }
      if (char === '{') depth++;
      if (char === '}' && --depth === 0) return source.slice(start, at - 1);
    }
    fail('花括号未闭合');
  }
  function quoted(): string {
    expect('"'); const start = at; let depth = 0;
    while (at < source.length) {
      const char = source[at++];
      if (char === '\\') { if (at < source.length) at++; continue; }
      if (char === '{') depth++;
      if (char === '}') depth--;
      if (char === '"' && depth === 0) return source.slice(start, at - 1);
    }
    fail('引号未闭合');
  }
  function value(): string {
    const parts: string[] = [];
    do {
      skip();
      if (source[at] === '{') parts.push(balancedValue());
      else if (source[at] === '"') parts.push(quoted());
      else {
        const start = at;
        while (at < source.length && !/[\s,})#]/.test(source[at])) at++;
        const token = source.slice(start, at);
        if (!token) fail('字段值缺失');
        if (/^\d+$/.test(token)) parts.push(token);
        else if (macros.has(token.toLowerCase())) parts.push(macros.get(token.toLowerCase())!);
        else fail(`未定义的字符串宏：${token}`);
      }
      skip();
      if (source[at] !== '#') break;
      at++;
    } while (true);
    return parts.join('');
  }
  // Non-entry prose and comments outside records are legal in BibTeX.
  while (at < source.length) {
    skip();
    if (at >= source.length) break;
    if (source[at] !== '@') { at++; continue; }
    at++;
    const type = identifier().toLowerCase();
    skip();
    const open = source[at];
    if (open !== '{' && open !== '(') fail('条目必须以 { 或 ( 开始');
    const close = open === '{' ? '}' : ')';
    at++;
    if (type === 'comment') {
      let depth = 1;
      while (at < source.length && depth > 0) {
        const char = source[at++];
        if (char === '\\') { at++; continue; }
        if (char === open) depth++;
        if (char === close) depth--;
      }
      if (depth) fail('注释未闭合');
      continue;
    }
    if (type === 'preamble') { value(); skip(); if (source[at] === ',') at++; expect(close); continue; }
    if (type === 'string') {
      const name = identifier().toLowerCase(); expect('='); macros.set(name, value());
      skip(); if (source[at] === ',') at++; expect(close); continue;
    }
    const start = at;
    while (at < source.length && source[at] !== ',' && source[at] !== close) at++;
    const key = source.slice(start, at).trim();
    if (!key || /[\s{}(),#%"\\]/.test(key)) fail('文献引用键无效');
    if (keys.has(key)) fail(`重复的文献引用键：${key}`);
    keys.add(key);
    const fields: Record<string, string> = {};
    while (source[at] !== close) {
      expect(','); skip();
      if (source[at] === close) break;
      const field = identifier().toLowerCase();
      if (field in fields) fail(`重复的字段：${field}`);
      expect('='); fields[field] = value(); skip();
      if (at >= source.length) fail('条目未闭合');
    }
    expect(close);
    result.push({ id: newId(), key, type, fields });
  }
  return result;
}

function bibValue(value: string): string {
  let balance = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '\\') { i++; continue; }
    if (value[i] === '{') balance++;
    if (value[i] === '}' && --balance < 0) throw new Error('文献字段包含未配对的花括号');
  }
  if (balance) throw new Error('文献字段包含未配对的花括号');
  return `{${value}}`;
}
export function serializeBibTeX(entries: BibliographyEntry[]): string {
  const keys = new Set<string>();
  return entries.map(entry => {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(entry.type) || !/^[^\s{}(),#%"\\]+$/.test(entry.key) || keys.has(entry.key)) throw new Error('文献类型或引用键无效或重复');
    keys.add(entry.key);
    const fields = Object.entries(entry.fields).map(([key, value]) => {
      if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key)) throw new Error('文献字段名称无效');
      return `  ${key} = ${bibValue(value)}`;
    });
    return `@${entry.type}{${entry.key},\n${fields.join(',\n')}\n}`;
  }).join('\n\n') + '\n';
}
