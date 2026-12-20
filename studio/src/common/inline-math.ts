export type Formula = { start: number; end: number; display: boolean; latex: string };

// Source offsets use UTF-16 just like Monaco. Keep code, escaped dollars and
// incomplete input literal. A single-dollar formula never crosses a line.
export function formulas(text: string): Formula[] {
  const found: Formula[] = [];
  const tokens =
    /^([ \t]*\x60{3,})[^\n]*\n[\s\S]*?^(?:\1[ \t]*$|(?![\s\S]))|^ *\x60{3,}[\s\S]*$|\x60+[^\x60\n]*\x60+|\\.|(\${1,2})/gm;
  for (let match; (match = tokens.exec(text));) {
    const mark = match[2];
    if (!mark) continue;
    const begin = tokens.lastIndex;
    const display = mark.length === 2;
    const close = display ? /(?:\\.|\$(?!\$)|[^\\$])*?\$\$/y : /(?:\\[^\n]|[^\\$\n])+\$/y;
    close.lastIndex = begin;
    if (!close.test(text)) continue;
    const end = close.lastIndex;
    const latex = text.slice(begin, end - mark.length).trim();
    if (latex) found.push({ start: match.index, end, display, latex });
    tokens.lastIndex = end;
  }
  return found;
}
