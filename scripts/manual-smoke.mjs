import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const topic = (page, name) =>
  page.locator('.zt-manual summary').filter({ has: page.getByText(name, { exact: true }) });
const settings = (page) => page.getByRole('dialog', { name: '设置', exact: true });
const panel = (page) => settings(page).getByRole('region', { name: '使用手册' });
const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';

async function manual(page) {
  await button(page.getByRole('navigation', { name: '论文工具' }), '设置').click();
  await button(settings(page), '使用手册').click();
  await panel(page).waitFor();
}

// Exercise the button while keeping the machine's clipboard untouched.
async function checkCopy(example) {
  const text = await example.locator('pre').textContent();
  const copy = button(example, '复制示例');
  const actual = await copy.evaluate(async (node) => {
    const clipboard = navigator.clipboard;
    let value;
    const original = Object.getOwnPropertyDescriptor(clipboard, 'writeText');
    try {
      Object.defineProperty(clipboard, 'writeText', {
        configurable: true,
        value: async (text) => {
          value = text;
        },
      });
      node.click();
      return value;
    } finally {
      if (original) Object.defineProperty(clipboard, 'writeText', original);
      else delete clipboard.writeText;
    }
  });
  assert.equal(actual, text);
  await copy.filter({ hasText: '已复制' }).waitFor();
}

async function startLesson(page, title) {
  await manual(page);
  await topic(page, title).click();
  await button(panel(page), '在沙箱中跟练 · ' + title).click();
  await page.locator('.zt-guide-card').waitFor();
}

// Follow real controls. No writes to the user's clipboard and no direct
// manipulation of the React store, guide progress or editor models.
export async function checkLesson(page, title) {
  await startLesson(page, title);
  const card = page.locator('.zt-guide-card');
  const highlighted = page.locator('[data-coach=true]');
  const done = button(card, '继续探索');
  const seen = new Set();
  const mouse = page.mouse;
  const drag = async (cite) => {
    if (cite) {
      await page.keyboard.insertText('相关内容见');
      await page.locator('.view-lines').filter({ hasText: '相关内容见' }).waitFor();
    }
    const from = await highlighted.boundingBox();
    const drop = await page.locator('.zt-guide-drop').boundingBox();
    assert.ok(from && drop);
    const end = drop.x + drop.width - 10;
    const y = drop.y + drop.height / 2;
    await mouse.move(from.x + 17, from.y + from.height / 2);
    await mouse.down();
    await mouse.move(from.x + 32, from.y + from.height / 2, { steps: 4 });
    await mouse.move(end - 3, y, { steps: 14 });
    await mouse.move(end, y);
    await mouse.up();
  };
  const examples = [];
  for (let n = 0; n < 19; n++) {
    if (await done.isVisible()) break;
    const step = await card.getAttribute('data-step');
    if (step === '回到目录') {
      await page.locator('.zt-guide-card[data-step="新建章节"]').waitFor();
      continue;
    }
    assert.ok(!seen.has(step), '重复步骤 ' + step);
    seen.add(step);
    const change = async () =>
      page.waitForFunction(
        (previous) => {
          const node = document.querySelector('.zt-guide-card');
          return node && (node.dataset.step !== previous || node.textContent.includes('练习已完成'));
        },
        step,
        { timeout: 4800 },
      );
    try {
      await highlighted.waitFor({ timeout: 5000 });
      const { guide, tag, cell, writing, search, keyword } = await highlighted.evaluate((el) => ({
        guide: el.dataset.guide ?? '',
        tag: el.tagName,
        cell: el.dataset.at,
        writing: el.matches('.monaco-editor'),
        search: el.matches('.zt-quick input'),
        keyword: el.matches('.zt-tag-editor input'),
      }));
      const example = card.locator('pre');
      if (guide.startsWith('place-') || guide.startsWith('cite-')) await drag(guide.startsWith('cite-'));
      else if (search) {
        await page.keyboard.insertText('引言');
        await page.keyboard.press('Enter');
      } else if (cell === '0-0') {
        await highlighted.evaluate(
          (el, text) => {
            const data = new DataTransfer();
            data.setData('text/plain', text);
            el.dispatchEvent(
              new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
            );
          },
          await example.textContent(),
        );
      } else if (await example.count()) {
        const text = await example.textContent();
        examples.push(text);
        if (writing || tag === 'TEXTAREA') {
          await page.waitForFunction(() => document.activeElement?.closest('[data-coach=true]'), null, {
            timeout: 2300,
          });
          if (step === '引用第一条文献') {
            await page.keyboard.insertText('记录方法见 ');
            await page.keyboard.type('[@ga');
            await page.locator('.zt-refs').getByText('@gateA', { exact: true }).first().waitFor();
            await page.keyboard.press('Enter');
            await page.keyboard.type(']');
            await page.keyboard.insertText('。');
          } else if (step === '同时引用两条文献') {
            await page.keyboard.insertText('两项资料相互印证 ');
            await page.keyboard.type('[@gateA; @gateB]');
            await page.keyboard.insertText('。');
          } else await page.keyboard.insertText(text);
        } else {
          await highlighted.fill(text);
          if (keyword) await page.keyboard.press('Enter');
        }
      } else await highlighted.click();
      await change();
    } catch (error) {
      throw new Error(title + ' / ' + step + ' / ' + (await card.innerText()).slice(0, 145), { cause: error });
    }
  }
  await done.waitFor();
  if (title === '文献') {
    assert.ok(examples.includes('记录方法见 [@gateA]。'));
    assert.ok(examples.some((text) => text.includes('[@gateA; @gateB]')));
    assert.equal(await page.locator('.zt-citations .zt-unused').count(), 0);
  }
  if (title === '图片') {
    assert.equal(await page.locator('.zt-caption-hint').first().textContent(), '图注：图书馆入口位置');
    assert.equal((await page.locator('.view-lines').innerText()).match(/@入馆路线/g)?.length, 2);
  }
  await page.locator('.zt-status .zt-spin').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.zt-stale').count(), 0);
  await done.click();
  await button(page, '退出沙箱').click();
  await page.locator('.zt-welcome').waitFor();
  console.log('PASS 独立跟练完成', title, seen.size);
}

const state = (page) =>
  page.evaluate(() => ['zufe.recent.v1', 'zufe.bib-checks.v1'].map((k) => localStorage.getItem(k)));

async function drafts(profile) {
  const dir = join(profile, 'drafts');
  const names = await readdir(dir).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return Promise.all(names.sort().map(async (name) => [name, await readFile(join(dir, name), 'utf8')]));
}

async function launch(page) {
  await manual(page);
  await button(panel(page), '启动沙箱工作区').click();
  await page.locator('.zt-sandbox-label').waitFor();
}

export async function checkManual(page, profile, available) {
  const before = await state(page);
  const original = await drafts(profile);
  await button(page, '打开使用手册').click();
  const reading = panel(page);
  await reading.waitFor();
  const topics = await reading.locator('summary strong').allTextContents();
  assert.deepEqual(topics, [
    '章节与大纲',
    '文字与语法',
    '图片',
    '表格',
    '公式',
    '代码',
    '文献',
    '论文属性',
    '编辑与预览',
  ]);
  for (const name of topics) {
    await topic(page, name).click();
    const expanded = reading.locator('details[open]');
    assert.equal(await expanded.count(), 1);
    assert.ok((await expanded.locator('li').count()) >= 3);
    const text = await expanded.innerText();
    if (name === '文献') {
      assert.match(text, /\[@gateA; @gateB\]/);
      await checkCopy(expanded.locator('.zt-guide-example').first());
    }
    if (name === '图片') {
      assert.match(text, /点此进行设置/);
      assert.match(text, /正文中的图片/);
      assert.match(text, /1 到 100/);
    }
    await button(expanded, '在沙箱中跟练 · ' + name).waitFor();
  }
  await button(reading, '启动沙箱工作区').click();
  const badge = page.locator('.zt-sandbox-label');
  await badge.waitFor();
  if (available) await page.locator('.zp-text').filter({ hasText: '图书馆入口位置' }).first().waitFor();
  for (const name of ['保存', '导出 PDF']) assert.equal(await button(page, name).count(), 0);
  const caption = page.getByRole('dialog', { name: '编辑图注' });
  await page.locator('.zt-caption-link').first().click();
  const width = caption.getByRole('spinbutton');
  assert.equal(await width.inputValue(), '75');
  await width.fill('42');
  await button(caption, '确定').click();
  await button(page, '图片').click();
  const gear = page.locator('[data-guide="caption-图片"]');
  await gear.click();
  assert.equal(await width.inputValue(), '42');
  await button(caption, '取消').click();
  await button(page, '文献').click();
  await button(page, '自动检查').click();
  const rules = page.getByRole('dialog', { name: '文献自动检查' });
  await rules.getByLabel('检查 online').check();
  await button(rules, '确定').click();
  await button(page, '属性').click();
  const title = page.getByLabel('中文题目', { exact: true });
  await title.fill('练习中的题目');
  await page.keyboard.press(modifier + '+s');
  await page
    .getByText(/沙箱仅供练习/)
    .first()
    .waitFor();
  await button(page, '新建论文').first().click();
  await button(page.getByRole('dialog', { name: '新建论文' }), '取消').click();
  assert.equal(await title.inputValue(), '练习中的题目');
  await button(page, '使用手册').click();
  const restart = button(reading, '重置沙箱工作区');
  await restart.click();
  const confirm = page.getByRole('dialog', { name: '重置本次练习？' });
  await button(confirm, '取消').click();
  assert.equal(await title.inputValue(), '练习中的题目');
  await restart.click();
  await button(confirm, '重置沙箱').click();
  await page.locator('.zt-command').filter({ hasText: '三天的入馆人数' }).waitFor();
  await button(page, '图片').click();
  await gear.click();
  assert.equal(await width.inputValue(), '75');
  await button(caption, '取消').click();
  await button(page, '文献').click();
  await button(page, '自动检查').click();
  assert.equal(await rules.getByLabel('检查 online').isChecked(), false);
  await button(rules, '取消').click();
  await button(page, '退出沙箱').click();
  await page.locator('.zt-welcome').waitFor();
  assert.deepEqual(await state(page), before);
  assert.deepEqual(await drafts(profile), original);
  // Exercise the modal spotlight, cancellation while a dialog owns focus,
  // and reloading without ever touching the application clipboard.
  await startLesson(page, '文字与语法');
  const card = page.locator('.zt-guide-card');
  const editor = page.locator('.monaco-editor[data-coach]');
  await editor.waitFor();
  const exit = await button(page, '退出沙箱').boundingBox();
  await page.mouse.click(exit.x + exit.width / 2, exit.y + exit.height / 2);
  await page.keyboard.press(modifier + '+,');
  await page.keyboard.press(modifier + '+b');
  assert.equal(await button(page, '收起侧栏').count(), 1);
  await editor.waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.keyboard.insertText('## 不完整的公式 $x');
  await card.getByText(/行内公式需要/).waitFor();
  assert.equal(await card.locator('pre').innerText(), '## 观察方法');
  await page.keyboard.insertText('$');
  await card.getByText('再分一级').waitFor();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('### 继续');
  await card.getByText('标出重点').waitFor();
  assert.match(await editor.locator('.view-lines').innerText(), /不完整的公式\s+\$x\$/);
  await button(page, '结束跟练').click();
  await button(page, '退出沙箱').click();
  await startLesson(page, '文献');
  const target = page.locator('[data-coach=true]');
  await target.click();
  await page.locator('.zt-reference-actions [data-coach]').first().click();
  const input = page.locator('textarea[data-coach]');
  await input.waitFor();
  await checkCopy(page.locator('.zt-guide .zt-guide-example'));
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Escape');
  await page.keyboard.press(modifier + '+o');
  await input.waitFor();
  await button(page, '结束跟练').click();
  await button(page.getByRole('dialog', { name: '粘贴 BibTeX 文献' }), '取消').click();
  await button(page, '属性').click();
  await title.fill('重启后不应出现的练习');
  await delay(660);
  assert.deepEqual(await drafts(profile), original);
  await page.reload();
  await page.locator('.zt-welcome').waitFor();
  assert.deepEqual(await state(page), before);
  assert.equal(await page.locator('.zt-guide').count(), 0);
  console.log('PASS 九节手册、临时图注与属性、独立文献规则、退出与取消重置、快捷键及重启隔离');
  for (const name of topics) await checkLesson(page, name);
  assert.deepEqual(await drafts(profile), original);
  assert.deepEqual(await state(page), before);
}

export async function checkSandboxReturn(page, { profile, project, intro, focusManuscriptEnd }) {
  const before = await state(page);
  const body = await readFile(intro, 'utf8');
  const index = await readFile(join(project, 'index.typ'), 'utf8');
  const editable = page.locator('.monaco-editor .view-lines');
  const pending = '尚未完成的论文草稿';
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n' + pending + ' $x');
  await launch(page);
  const backups = await drafts(profile);
  assert.ok(backups.some(([, value]) => value.includes(pending)));
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n沙箱中的另一段话。');
  await button(page, '属性').click();
  await page.getByLabel('中文题目', { exact: true }).fill('仅用于本次操作');
  await delay(620);
  assert.deepEqual(await drafts(profile), backups);
  assert.equal(await readFile(intro, 'utf8'), body);
  assert.equal(await readFile(join(project, 'index.typ'), 'utf8'), index);
  await button(page, '退出沙箱').click();
  await editable.filter({ hasText: pending }).waitFor();
  assert.equal(await editable.filter({ hasText: '沙箱中的另一段话' }).count(), 0);
  assert.deepEqual(await state(page), before);
  await button(page, '向右拆分编辑器').click();
  await page.getByRole('treeitem', { name: '结论', exact: true }).locator(':scope > .zt-outline-row').click();
  const second = page.locator('.zt-source[aria-label="源码编辑 2"][data-focused=true]');
  await second.locator('.monaco-editor .editor-scrollable').click({ position: { x: 12, y: 14 } });
  await page.keyboard.insertText('结论里的未完成思路');
  await launch(page);
  await button(page, '退出沙箱').click();
  await second.locator('.view-lines').filter({ hasText: '结论里的未完成思路' }).waitFor();
  await page.locator('.zt-status').getByText('行 1，列 10', { exact: true }).waitFor();
  assert.equal(await page.locator('.zt-source .zt-tab[data-active=true]').count(), 2);
  await button(page, '打开论文').first().click();
  await button(page.getByRole('dialog', { name: '保存当前论文？' }), '放弃修改').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  await launch(page);
  await button(page, '属性').click();
  await page.getByLabel('中文题目', { exact: true }).fill('打开其他论文后自动清除');
  await button(page, '打开论文').first().click();
  await page.locator('.zt-sandbox-label').waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await readFile(intro, 'utf8'), body);
  assert.equal(await readFile(join(project, 'index.typ'), 'utf8'), index);
  assert.deepEqual(await state(page), before);
  assert.deepEqual(await drafts(profile), []);
  console.log('PASS 未完成的草稿、分栏和光标跨沙箱恢复，直接打开论文后无沙箱内容、草稿或最近记录');
}
