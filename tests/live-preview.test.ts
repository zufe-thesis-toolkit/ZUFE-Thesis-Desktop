import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { LivePreview } from '../studio/src/node/live-preview';

const exe = resolve(
  'runtime/plugins/tinymist/extension/out',
  process.platform === 'win32' ? 'tinymist.exe' : 'tinymist',
);
test(
  'incremental preview follows unsaved chapters and resources and discards stale output on errors',
  { skip: !existsSync(exe) && 'requires the bundled Tinymist runtime' },
  async (t) => {
    const live = new LivePreview(exe);
    t.after(() => live.dispose());
    const setup = { files: [], fallback: [] };
    const render = (body: string, asset = 'A') =>
      live.render(
        'paper',
        setup,
        new Map([
          ['index.typ', Buffer.from('#include "article/example.typ"')],
          ['article/example.typ', Buffer.from(body + '\n\n#read("../assets/name.txt")')],
          ['assets/name.txt', Buffer.from(asset)],
        ]),
      );
    const first = await render('Original');
    assert.equal(first.subarray(0, 5).toString(), '%PDF-');
    const next = await render('Unsaved');
    assert.ok(!first.equals(next));
    assert.equal(await render('Unsaved'), next);
    const changed = await render('Unsaved', 'B');
    assert.ok(!next.equals(changed));
    await assert.rejects(render('#notAFunction()', 'B'));
    assert.equal((await render('Recovered')).subarray(0, 5).toString(), '%PDF-');
  },
);
