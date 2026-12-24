import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { LivePreview } from '../studio/src/node/live-preview';

const exe = resolve('runtime/tinymist/out', process.platform === 'win32' ? 'tinymist.exe' : 'tinymist');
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

test(
  'queued typesetting never returns a prior frame across bad edits, chapter changes or sessions',
  { skip: !existsSync(exe) && 'requires the bundled Tinymist runtime', timeout: 60000 },
  async (t) => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const live = new LivePreview(exe);
    t.after(() => live.dispose());
    const setup = { files: [], fallback: [] };
    const frames = Array.from({ length: 64 }, (_, i) => {
      const root = i % 32 < 16 ? '练习' : '论文';
      const damaged = i % 11 === 4;
      const label = 'Frame' + i.toString().padStart(4, '0') + 'Z';
      const article = i % 16 < 8 ? 'first' : 'second';
      const entries = new Map([
        ['index.typ', Buffer.from('#include "article/' + article + '.typ"')],
        ['article/' + article + '.typ', Buffer.from(damaged ? '#notAFunction()' : label)],
      ]);
      return { label, damaged, pending: live.render(root, setup, entries) };
    });
    const results = await Promise.allSettled(frames.map((f) => f.pending));
    for (const [i, frame] of frames.entries()) {
      const result = results[i];
      assert.equal(result.status, frame.damaged ? 'rejected' : 'fulfilled', frame.label);
      if (result.status === 'rejected') continue;
      const task = getDocument({ data: new Uint8Array(result.value), useSystemFonts: false });
      try {
        const page = await (await task.promise).getPage(1);
        const text = (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join('');
        assert.equal(text, frame.label);
      } finally {
        await task.destroy();
      }
    }
  },
);

test(
  'a missing incremental compiler fails promptly and releases its pending request',
  { timeout: 10000 },
  async (t) => {
    const live = new LivePreview(exe + '.unavailable');
    t.after(() => live.dispose());
    const entries = new Map([['index.typ', Buffer.from('Test')]]);
    for (let i = 0; i < 3; i++)
      await assert.rejects(live.render('temporary', { files: [], fallback: [] }, entries));
  },
);
