import { tex2typst, typst2tex } from 'tex2typst';

// A multi-letter identifier in native math is a variable lookup. An italic
// string keeps a word such as TeX together without introducing a dependency on
// a variable of the same name, or exposing the converter's "T e X" spacing.
export function nativeMath(latex: string): string {
  const input = latex.trim();
  if (/^[A-Za-z]{2,}$/.test(input)) return 'italic("' + input + '")';
  const output = tex2typst(input, { nonStrict: false });
  if (!input || !output.trim() || /(?<!\\)[#$]/.test(output)) throw new Error('请检查 LaTeX 公式。');
  return output;
}

export function latexMath(expression: string, blockMathMode: boolean): string {
  const source = expression.trim();
  const word = /^italic\("([A-Za-z]+)"\)$/.exec(source);
  if (word) return word[1];
  // Older saves may already contain a sequence of individual math letters.
  if (/^[a-zA-Z](?: +[a-zA-Z])+$/.test(source)) return source.replaceAll(' ', '');
  const input = source.replace(/#sym\.paren\.([lr])\b/g, (_, side) => (side === 'l' ? '(' : ')'));
  if (input.includes('#') || input.includes('//')) throw new Error('公式包含原生表达式。');
  const latex = typst2tex(input, { blockMathMode }).replace(/\\([ij])(?=\.)/g, '$1');
  if (!latex || (!blockMathMode && latex.includes('\n'))) throw new Error('无法转换公式。');
  nativeMath(latex);
  return latex;
}
