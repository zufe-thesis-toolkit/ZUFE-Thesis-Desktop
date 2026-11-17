import type { Target } from '../thesis';
import type { Compilation } from './native';

export interface ReferenceDisplay { text: string; broken: boolean; pending: boolean; }
const names = { heading: '章节', image: '图', table: '表', mathBlock: '式', codeListing: '代码', bibliography: '文献' } as const;
export function referenceDisplay(target: Target | undefined, compilation: Compilation | null, revision: number): ReferenceDisplay {
  if (!target?.available) return { text: target ? '［目标未包含在本稿中］' : '［引用目标已不存在］', broken: true, pending: false };
  const current = compilation?.revision === revision;
  const label = names[target.kind];
  if (current) {
    if (target.kind === 'bibliography') {
      const numbers = compilation.citations?.find(entry => entry.key === target.label)?.numbers;
      if (numbers?.length) return { text: `[${[...new Set(numbers)].join(',')}]`, broken: false, pending: false };
    } else {
      const number = compilation.references?.find(entry => entry.label === target.label)?.number;
      if (number) return { text: `${label} ${number}`, broken: false, pending: false };
    }
  }
  return { text: `${label}：${target.title.slice(0,24)}${target.title.length > 24 ? '…' : ''}`, broken: false, pending: true };
}
