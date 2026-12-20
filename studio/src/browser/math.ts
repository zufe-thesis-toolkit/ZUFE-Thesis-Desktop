import katex from 'katex';
import 'katex/dist/katex.min.css';
import '../../src/browser/math.css';
import type { Formula } from '../common/inline-math';

export function render(node: HTMLElement, f: Formula) {
  try {
    katex.render(f.latex, node, {
      displayMode: f.display,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 12,
      maxExpand: 500,
    });
    return true;
  } catch {
    return false;
  }
}
