// npm run stress:gui [-- /path/to/executable]. Only generated papers and
// temporary Electron profiles are used. Pass a seed to repeat the actions.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { checkFonts, launchDesktop, closeDesktop, focusManuscriptEnd } from './test-desktop.mjs';
import { stressLessons } from './stress-lessons.mjs';

const seed = Number(process.env.ZUFE_STRESS_SEED || 24122026);
const rounds = Number(process.env.ZUFE_STRESS_ROUNDS || 3);
const cycles = Number(process.env.ZUFE_STRESS_CYCLES || 0);
assert.ok(Number.isSafeInteger(cycles) && cycles >= 0);
assert.ok(
  Number.isSafeInteger(seed) && seed > 0 && seed <= 0xffffffff && Number.isSafeInteger(rounds) && rounds > 0,
);
let state = seed;
const pick = (values) => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return values[Math.floor(((state >>> 0) / 4294967296) * values.length)];
};
const work = await mkdtemp(join(tmpdir(), 'zufe-desktop-stress-'));
const profile = join(work, 'profile'),
  project = join(work, '试写 𝟙.zufe');
const options = {
  profile,
  project,
  output: join(work, '测试.pdf'),
  fontDir: process.env.ZUFE_FONT_PATH && resolve(process.env.ZUFE_FONT_PATH),
  executablePath: process.argv[2] && resolve(process.argv[2]),
};
const shots = process.env.ZUFE_STRESS_SHOTS === '1';
const folder = resolve('output/playwright', 'stress-' + seed);
const stats = {
  seed,
  rounds,
  cycles,
  verifiedFrames: 0,
  guided: 0,
  blockedClicks: 0,
  blockedKeys: 0,
  lessons: 0,
  confirmations: 0,
  pdf: 0,
  picker: 0,
  sandboxes: 0,
  edits: 0,
  widths: 0,
  previewRetries: 0,
  ranges: 0,
  manualTables: 0,
  sentences: 0,
  resets: 0,
  tables: 0,
  disabledAlignments: 0,
  searches: 0,
  panels: 0,
  types: 0,
  restarts: 0,
  profiles: 0,
  reloads: 0,
};
const start = Date.now();
let app, page, errors;
const launch = async () => {
  ({ app, page, errors } = await launchDesktop(options));
  page.setDefaultTimeout(6500);
};
const record = async (name) => {
  if (shots) await page.screenshot({ path: join(folder, name + '.png') });
};
const b = (name, scope = page) => scope.getByRole('button', { name, exact: true });
const click = (name, scope) => b(name, scope).click();
const l = (selector) => page.locator(selector);
const key = (name) => page.keyboard.press(name);
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const type = (txt) => page.keyboard.insertText(txt);
const focus = () => focusManuscriptEnd(page);
const healthy = async () => {
  assert.deepEqual(errors, []);
  assert.equal(await l('.zt-workspace').count(), 1);
  assert.ok(await l('.zt-workspace').isVisible());
  assert.equal(await l('dialog[open]').count(), 0);
};
async function drafts() {
  const dir = join(profile, 'drafts');
  // atomicWrite flushes a temporary .zufe-<uuid> before renaming it. Don't
  // use a partially published draft as the baseline for restart or corruption.
  for (let attempt = 0; attempt < 100; attempt++) {
    const files = await readdir(dir).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
      return [];
    });
    if (!files.some((file) => file.startsWith('.zufe-')))
      return Promise.all(files.sort().map(async (f) => [f, await readFile(join(dir, f), 'utf8')]));
    await delay(50);
  }
  throw new Error('草稿写入未完成，请检查临时文件。');
}
const disk = async () => {
  const paths = (await readdir(project, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
  return Promise.all(paths.map(async (path) => [path, await readFile(path)]));
};
async function openSandbox() {
  await click('启动沙箱工作区');
  await l('.zt-sandbox-label').waitFor();
  await l('.view-lines').filter({ hasText: '观察地点' }).waitFor();
  assert.equal(await b('保存').count(), 0);
  stats.sandboxes++;
}
async function leave() {
  await click('退出沙箱');
  await l('.zt-welcome').waitFor();
  await healthy();
}
const layouts = [
  [1250, 820, 260, 50, 'dark', 16, true, 'width'],
  [970, 615, 420, 72, 'light', 32, false, '100'],
  [1470, 920, 190, 28, 'dark', 12, true, 'page'],
  [990, 660, 190, 28, 'light', 22, true, 'page'],
];

async function reload() {
  await page.reload();
  await l('.zt-welcome').waitFor({ timeout: 20000 });
  await healthy();
  stats.reloads++;
}

// Exercise the same get/set calls that run on a student's next launch.
// Patches are scoped to one renderer document, in the disposable profile.
async function damagedPreferences() {
  for (const raw of [
    '{"fontSize":2',
    'null',
    '["",null,1,{}]',
    JSON.stringify({ theme: 'blue', fontSize: -20, zoom: null, large: 'true', wrap: 1 }),
  ]) {
    await page.evaluate((raw) => {
      for (const key of [
        'ui.v1',
        'recent.v1',
        'editor.width',
        'panel.width',
        'outline.height',
        'resources.height.图片',
        'bib-checks.v1',
      ]) {
        localStorage.setItem('zufe.' + key, raw);
      }
    }, raw);
    await reload();
    await b('打开使用手册').waitFor();
    await openSandbox();
    await click('图片');
    await l('.zt-gallery').waitFor();
    await leave();
    assert.deepEqual(
      await page.evaluate(() =>
        ['ui.v1', 'recent.v1', 'editor.width', 'panel.width', 'bib-checks.v1'].map((key) =>
          JSON.parse(localStorage.getItem('zufe.' + key)),
        ),
      ),
      [
        { theme: 'dark', fontSize: 16, wrap: true, lineNumbers: true, zoom: 'width', large: false },
        [],
        50,
        260,
        {},
      ],
    );
    stats.profiles++;
  }
  await page.addInitScript(() => {
    const name = sessionStorage.getItem('test.unavailable');
    if (name !== 'getItem' && name !== 'setItem') return;
    sessionStorage.removeItem('test.unavailable');
    const original = Storage.prototype[name];
    window.denied = [];
    Storage.prototype[name] = function (key, ...rest) {
      if (this === localStorage && typeof key === 'string' && key.startsWith('zufe.')) {
        window.denied.push(key);
        throw new DOMException('Unavailable', name === 'getItem' ? 'SecurityError' : 'QuotaExceededError');
      }
      return original.call(this, key, ...rest);
    };
  });
  for (const method of ['getItem', 'setItem']) {
    await page.evaluate((key) => sessionStorage.setItem('test.unavailable', key), method);
    await reload();
    await openSandbox();
    await click('文献');
    await leave();
    const denied = await page.evaluate(() => window.denied);
    assert.ok(
      denied?.includes('zufe.ui.v1') &&
        denied?.includes('zufe.recent.v1') &&
        denied?.includes('zufe.bib-checks.v1'),
      method + ' ' + JSON.stringify(denied),
    );
    stats.profiles++;
  }
  await reload();
  console.log('PASS 偏好损坏、无法读取设置、无法写入设置');
}

async function measure(round) {
  // Check teardown after many real mounts. Retained heap and DOM counters
  // are diagnostics, not hard limits tied to a particular OS or runtime.
  await healthy();
  assert.equal(
    await l(
      '.zt-source,.monaco-editor,.zp-sheet,.zt-guide,.zp-lesson-detail,.zp-lesson-result,[data-coach]',
    ).count(),
    0,
  );
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('HeapProfiler.collectGarbage');
    const heap = await session.send('Runtime.getHeapUsage');
    const counters = await session.send('Memory.getDOMCounters');
    const attached = await page.evaluate(() => document.getElementsByTagName('*').length);
    console.log(
      'MEM',
      JSON.stringify({ round, attached, ...counters, jsMiB: Math.round(heap.usedSize / 104857.6) / 10 }),
    );
    return counters;
  } finally {
    await session.detach();
  }
}

async function layout(i) {
  const [w, h, sidebar, ratio, theme, fontSize, wrap, zoom] = layouts[i % layouts.length];
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setContentSize(w, h);
      win.center();
    },
    [w, h],
  );
  await page.evaluate(
    ([sidebar, ratio, prefs]) => {
      localStorage.setItem('zufe.ui.v1', JSON.stringify(prefs));
      localStorage.setItem('zufe.editor.width', String(ratio));
      localStorage.setItem('zufe.panel.width', String(sidebar));
      localStorage.setItem('zufe.outline.height', String(prefs.large ? 85 : 45));
      localStorage.setItem('zufe.resources.height.图片', String(prefs.large ? 15 : 46));
    },
    [sidebar, ratio, { theme, fontSize, wrap, zoom, lineNumbers: i % 2 === 0, large: i % 2 !== 0 }],
  );
  await reload();
  console.log('VIEW', i, await page.evaluate(() => [innerWidth, innerHeight]), theme, fontSize);
}
const fragments = [
  '## 课题',
  '🌷译名𠀀',
  '1. 列表\n2. 例',
  '\t',
  '正文 [@gateA; @gateB]。',
  '\n\n### ',
  '甲**乙',
  '（@',
  '{',
  '$$a+z',
  '$$',
  '$$x=2$$',
  '$$\\frac{1',
  '```python\nprint(3)\n',
  '</>',
  '〄 ',
  'a\u0308',
  '!!',
  '\n全文见 @入口示意图。',
  '\n\n{@入口示意图}\n',
  '^[]',
  '@',
  '\n\n',
  '[=]',
  '~text~',
];
async function editorStorm() {
  await focus();
  for (let i = 0; i < 65; i++) {
    if (i % 10 === 8) await key(pick(['Backspace', mod + '+z', mod + '+Shift+z', 'Enter', 'ArrowLeft', 'End']));
    else await type(pick(fragments));
    stats.edits++;
  }
  await key('Escape');
  await key(mod + '+s');
  await page
    .getByText(/沙箱仅供练习/)
    .first()
    .waitFor();
  await healthy();
}
async function navigation() {
  for (let i = 0; i < 12; i++) {
    await l('.zt-command').click();
    const input = page.getByPlaceholder('搜索论文中的章节');
    await input.fill(pick(['', '三天', '引言', '未找到', '##', '𠀀'.repeat(380)]));
    if (i % 2) await key('Escape');
    else await page.mouse.click(34, 335);
    await input.waitFor({ state: 'hidden' });
    stats.searches++;
  }
  for (let i = 0; i < 27; i++) {
    const dest = pick(['大纲', '表格', '图片', '代码', '公式', '文献', '属性']);
    await click(dest);
    stats.panels++;
  }
  if ((await b('属性').getAttribute('aria-current')) !== 'true') await click('属性');
  const select = l('.zt-properties').getByLabel('论文类型');
  await select.waitFor();
  const types = await select.locator('option').evaluateAll((items) => items.map((item) => item.value));
  assert.ok(types.length >= 3);
  for (let i = 0; i < 12; i++) {
    await select.selectOption(pick(types));
    stats.types++;
  }
  await select.selectOption(types[0]);
  await click('大纲');
  await healthy();
}
async function gridStorm() {
  await click('表格');
  await click('表格设置 每日人数');
  const dialog = page.getByRole('dialog', { name: '表格设置' });
  const cells = dialog.locator('input[data-at]:visible');
  await cells.first().waitFor();
  // Playwright's default click would wait for a diagonal cell to lose
  // its automatic alignment. Exercise the actual disabled hit area.
  async function hit(action) {
    const box = await action.boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  const values = () =>
    cells.evaluateAll((items) => items.map((el) => [el.dataset.at, el.value, el.style.textAlign]));
  await cells.first().click();
  await click('下斜线', dialog);
  await dialog.locator('input[data-at="0-0-upper"]').waitFor();
  const before = await values();
  for (const command of ['左对齐', '居中', '右对齐']) {
    const action = b(command, dialog);
    assert.ok(await action.isDisabled());
    await hit(action);
    assert.deepEqual(await values(), before);
    stats.disabledAlignments++;
  }
  await click('取消', dialog);
  await click('表格设置 每日人数');
  await cells.first().waitFor();
  assert.equal(await dialog.locator('input[data-at="0-0-upper"]').count(), 0);
  for (let i = 0; i < 50; i++) {
    const count = await cells.count();
    assert.ok(count > 0);
    const input = cells.nth(pick([...Array(count).keys()]));
    if (i % 6 === 0) await input.fill(pick(fragments));
    else if (i % 4 === 0) await input.dragTo(cells.first());
    else if (i % 8 === 1) {
      await input.evaluate(
        (node, text) => {
          const data = new DataTransfer();
          data.setData('text/plain', text);
          node.dispatchEvent(
            new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
          );
        },
        pick(['甲\t乙\n1\t2', '\t\t\n\n', '日期\t金额\n2026\t-0.1\n二\t八\t三', '🌿\r\n中', '"a\tb"\t""\r\n1\t2']),
      );
    } else {
      const option = pick([
        '撤销',
        '重做',
        '下斜线',
        '无斜线',
        '左对齐',
        '右对齐',
        '居中',
        '加行',
        '加列',
        '合并单元格',
        '拆分单元格',
      ]);
      const action = b(option, dialog);
      if ((await action.isVisible()) && (await action.isEnabled())) await hit(action);
      else await input.click();
    }
    stats.tables++;
  }
  await click('取消', dialog);
  await healthy();
}
async function restarts(round) {
  for (let j = 0; j < 10; j++) {
    await openSandbox();
    if (!j) await gridStorm();
    if (j % 3 === 0) await navigation();
    if (j % 2 === 0) await editorStorm();
    else {
      await click('属性');
      await page.getByLabel('中文题目', { exact: true }).fill('只属于沙箱的改动' + round + '-' + j);
    }
    if (j === 4 || j === 8) {
      await reload();
    } else await leave();
  }
  assert.deepEqual(await drafts(), []);
}

async function cycleSessions() {
  // Do not reload the renderer here. Leaked handlers and stale models tend
  // to be invisible when launching a new app for every operation.
  const samples = [];
  for (let i = 0; i < cycles; i++) {
    await openSandbox();
    assert.equal(await l('.view-lines').filter({ hasText: '本轮标记' }).count(), 0);
    await focus();
    const text = '本轮标记' + (i + 10000);
    await type('\n\n' + text);
    stats.edits++;
    if (i % 2 === 0) {
      // Wait for the new preview before some exits and interrupt others.
      await page.waitForFunction(
        (t) =>
          [...document.querySelectorAll('.zp-text')].some((el) => el.textContent.replace(/\s/g, '').includes(t)),
        text,
      );
      stats.verifiedFrames++;
    }
    if (i % 3 === 1) {
      await key(mod + '+\\');
      await l('.zt-source').nth(1).waitFor();
    }
    await leave();
    if (i % 10 === 9 || i + 1 === cycles) {
      await delay(280);
      const current = await measure('连续' + (i + 1));
      samples.push(current);
      // Catch sustained growth, not small variations between GC passes.
      if (samples.length >= 3)
        for (const key of ['nodes', 'jsEventListeners']) {
          const tail = samples.slice(-3).map((s) => s[key]);
          assert.ok(
            !(tail[0] < tail[1] && tail[1] < tail[2] && current[key] > samples[0][key] * 2),
            key + ' ' + JSON.stringify(tail),
          );
        }
    }
  }
  assert.deepEqual(await drafts(), []);
}
async function recovery() {
  // None of these paths exist outside this run. The first restart bypasses
  // the normal close prompt after the recovery file is durably observable.
  const title = '学生试写的文章';
  const intro = join(project, 'article', 'introduction.typ');
  await click('新建论文');
  const dialog = page.getByRole('dialog', { name: '新建论文' });
  await dialog.getByLabel('论文题目').fill(title);
  await click('选择保存位置', dialog);
  await focus();
  const unsaved = '退出前尚未保存的内容。';
  await type(unsaved);
  for (let i = 0; i < 100 && !(await drafts()).some(([, text]) => text.includes(unsaved)); i++) await delay(80);
  assert.ok((await drafts()).some(([, text]) => text.includes(unsaved)));
  const initial = await disk();
  const savedDrafts = await drafts();
  assert.ok(!(await readFile(intro, 'utf8')).includes(unsaved));
  await healthy();
  await closeDesktop(app);
  await launch();
  stats.restarts++;
  await l('.zt-recent').getByText(title, { exact: true }).waitFor();
  await delay(600);
  await record('欢迎使用');
  if (shots && (rounds - 1) % layouts.length !== 0) {
    await layout(0);
    await delay(600);
    await record('欢迎使用（深色）');
  }
  await openSandbox();
  await editorStorm();
  await leave();
  assert.deepEqual(await drafts(), savedDrafts);
  assert.deepEqual(await disk(), initial);
  await click('打开论文');
  await l('.view-lines').filter({ hasText: unsaved }).waitFor();
  await key(mod + '+s');
  await l('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.ok((await readFile(intro, 'utf8')).includes(unsaved));
  const good = await disk();
  await focus();
  const next = '新录入的内容。';
  await type(next);
  const moved = join(work, '移动后的章节.typ');
  await rename(intro, moved);
  await key(mod + '+s');
  await page
    .getByText(/其他地方修改|无法保存|未找到/)
    .first()
    .waitFor();
  assert.ok((await readFile(moved, 'utf8')).includes(unsaved));
  await rename(moved, intro);
  assert.deepEqual(await disk(), good);
  await l('.view-lines').filter({ hasText: next }).waitFor();
  await click('保存');
  await l('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.ok((await readFile(intro, 'utf8')).includes(next));
  await focus();
  await type('将被截断的临时草稿。');
  for (let i = 0; i < 100 && !(await drafts()).some(([, text]) => text.includes('被截断')); i++) await delay(80);
  const file = (await drafts()).find(([, text]) => text.includes('被截断'));
  assert.ok(file);
  await healthy();
  await closeDesktop(app);
  const partial = file[1].slice(0, Math.floor(file[1].length / 2));
  await writeFile(join(profile, 'drafts', file[0]), partial);
  await launch();
  stats.restarts++;
  await click('打开论文');
  await l('.view-lines').filter({ hasText: next }).waitFor();
  assert.equal(await l('.view-lines').filter({ hasText: '被截断' }).count(), 0);
  assert.ok((await drafts()).some(([name, text]) => name.endsWith('.bak') && text === partial));
  await healthy();
  console.log('PASS 退出与重启、草稿恢复、沙箱隔离、文件被移走后重试、截断草稿隔离');
}
// In the editor this is @观察记录（3）. After a later edit and a full
// reopen, both the native label and the printed cross-reference must still
// point to the third occurrence, not the first or second with that title.
async function duplicateHeadings() {
  const intro = join(project, 'article', 'introduction.typ');
  const preview = async () => {
    await l('.view-lines').filter({ hasText: '观察记录（3）' }).waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.zp-text')].some((e) =>
        /小节定位见[^。]*1\.3[^。]*。核对丙组/.test(e.textContent.replace(/\s/g, '')),
      ),
    );
    await healthy();
  };
  const atThird = async () => {
    const content = await readFile(intro, 'utf8');
    const headings = [...content.matchAll(/^== 观察记录(?: <([^>]+)>)?/gm)];
    assert.equal(headings.length, 3);
    const key = /小节定位见\s*@([\w-]+)/.exec(content)?.[1];
    assert.ok(key && headings[2][1] === key, content);
    await preview();
  };
  await focus();
  await key(mod + '+a');
  await type('## 观察记录\n\n甲组。\n\n## 观察记录\n\n乙组。\n\n## 观察记录\n\n丙组。');
  await l('.view-lines').filter({ hasText: '丙组' }).waitFor();
  await type('\n\n小节定位见 @观察记录（3）。');
  await l('.view-lines').filter({ hasText: '观察记录（3）' }).waitFor();
  await type('核对丙组。');
  await preview();
  await key(mod + '+s');
  await l('.zt-status').getByText('已保存', { exact: true }).waitFor();
  await atThird();
  await reload();
  await click('打开论文');
  await atThird();
  await record('重名小节');
  console.log('PASS 三个同名小节，保存前后及重开后的 PDF 始终引用 1.3');
}
try {
  console.log('SEED', seed);
  if (shots) await mkdir(folder, { recursive: true });
  await launch();
  await checkFonts(page, profile, options.fontDir);
  if (cycles) {
    await layout(0);
    await cycleSessions();
  }
  await damagedPreferences();
  for (let round = 0; round < rounds; round++) {
    await layout(round);
    if (!round && shots) {
      await delay(600);
      await record('首次使用');
    }
    await stressLessons(page, { pick, stats, record, round });
    await healthy();
    await measure(round);
    await restarts(round);
    console.log(JSON.stringify({ ...stats, round, elapsed: Date.now() - start }));
  }
  await recovery();
  await duplicateHeadings();
  console.log('PASS GUI', JSON.stringify({ ...stats, elapsed: Date.now() - start }));
} catch (error) {
  console.error('FAILED', JSON.stringify(stats), errors?.slice(0, 5));
  if (page && !page.isClosed()) {
    await record('失败现场').catch(() => {});
    console.error(
      (
        await l('.zt-workspace')
          .innerText({ timeout: 900 })
          .catch(() => '')
      ).slice(-440),
    );
  }
  throw error;
} finally {
  await closeDesktop(app);
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
