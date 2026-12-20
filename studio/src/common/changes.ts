export interface Side {
  line: number;
  text: string;
}
export interface Line {
  before?: Side;
  after?: Side;
  context?: boolean;
  separator?: string;
}
export interface Change {
  path: string;
  kind: 'added' | 'deleted' | 'modified';
  binary: boolean;
  removed: number;
  added: number;
  rows: Line[];
}

// Git's unified diff emits a run of deletions followed by insertions. Pair
// only within a run; surrounding context aligns the two panes again.
export function compare(diff: string): Change[] {
  const result: Change[] = [];
  for (const block of diff.split(/^diff --git /m)) {
    if (!block) continue;
    const [header, ...body] = block.split('\n');
    const path = header.match(/^a\/(.+) b\/\1$/)?.[1];
    if (!path) continue;
    const change: Change = {
      path,
      kind: body[0]?.startsWith('new file')
        ? 'added'
        : body[0]?.startsWith('deleted file')
          ? 'deleted'
          : 'modified',
      binary: false,
      removed: 0,
      added: 0,
      rows: [],
    };
    const left: Side[] = [],
      right: Side[] = [];
    function flush() {
      for (let i = 0; i < Math.max(left.length, right.length); i++)
        change.rows.push({ before: left[i], after: right[i] });
      change.removed += left.length;
      change.added += right.length;
      left.length = right.length = 0;
    }
    let hunk = false,
      old = 0,
      next = 0;
    for (const line of body) {
      const pos = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (pos) {
        flush();
        old = Number(pos[1]);
        next = Number(pos[2]);
        if (hunk || old > 1 || next > 1) change.rows.push({ separator: line });
        hunk = true;
      } else if (!hunk) {
        if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) change.binary = true;
      } else if (line[0] === '-') left.push({ line: old++, text: line.slice(1) });
      else if (line[0] === '+') right.push({ line: next++, text: line.slice(1) });
      else if (line[0] === ' ') {
        flush();
        const text = line.slice(1);
        change.rows.push({ before: { line: old++, text }, after: { line: next++, text }, context: true });
      }
    }
    flush();
    result.push(change);
  }
  return result;
}
