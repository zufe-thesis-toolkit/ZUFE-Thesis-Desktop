import { tex2typst, typst2tex } from 'tex2typst';
import type { Issue } from './protocol';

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

// The converter accepts partial expressions such as x+ and x(. Keep them
// editable and flag them without declaring mixed intervals like [0,1) invalid.
export function unfinishedMath(source: string): Pick<Issue, 'message' | 'severity'> | undefined {
  if (/(?<!\\)[_^]\s*(?:\{\s*\})?\s*$/u.test(source))
    return { severity: 'warning', message: '上下标缺少内容。请在 ^ 或 _ 后填写表达式，例如 x^{2} 或 x_{i}。' };
  if (/(?<![\\^_])[+=*/-]\s*$/.test(source))
    return { severity: 'warning', message: '公式以运算符结尾，请检查右侧是否缺少内容。' };
  if (/\\(?:left|right)\s*\./.test(source)) return;
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\') {
      i++;
      continue;
    }
    if (source[i] === '(' || source[i] === '[') depth++;
    if ((source[i] === ')' || source[i] === ']') && --depth < 0) break;
  }
  if (depth) return { severity: 'error', message: '请检查公式中的圆括号和方括号是否成对。' };
}

export function mathError(source: string, error: unknown): string {
  if (!source.trim()) return '公式不能为空。请填写内容，或删除多余的 $。';
  const command = error instanceof Error && /Unknown token: (\\[a-zA-Z]+)/.exec(error.message);
  if (command) return '无法识别公式命令 ' + command[1] + '，请检查拼写。';
  let braces = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\') {
      i++;
      continue;
    }
    if (source[i] === '{') braces++;
    if (source[i] === '}' && --braces < 0) break;
  }
  if (braces) return '公式中的花括号没有配对。请检查 { 和 }。';
  if (/\\(?:[dt]?frac)\b/.test(source)) return '请检查分数的分子和分母，例如 \\frac{a}{b}。';
  return unfinishedMath(source)?.message ?? '公式暂时无法转换，请检查 LaTeX 命令、上下标和括号。';
}
