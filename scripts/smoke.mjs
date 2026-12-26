// Usage: node scripts/smoke.mjs [packaged-executable]
// Set ZUFE_FONT_PATH to a licensed font directory to exercise import and PDF export.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchDesktop, closeDesktop, checkFonts, focusManuscriptEnd } from './test-desktop.mjs';
import { checkManual, checkSandboxReturn } from './manual-smoke.mjs';

const executablePath = process.argv[2] && resolve(process.argv[2]);
const fontDir = process.env.ZUFE_FONT_PATH && resolve(process.env.ZUFE_FONT_PATH);
const work = await mkdtemp(join(tmpdir(), 'zufe-smoke-'));
const profile = join(work, 'profile');
const project = join(work, '论文 ①.zufe');
const intro = join(project, 'article', 'introduction.typ');
const output = join(work, '论文 ① #%25.pdf');
const sentence = '数字化转型对学生的影响有待进一步研究。';
const manuscript = '## 研究背景\n\n背景说明。\n\n### 研究思路\n\n' + sentence;
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function undoToSaved(page) {
  const dot = page.locator('.zt-save-dot');
  const status = page.locator('.zt-status');
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  // Monaco groups newlines and typed text into separate undo steps.
  for (let i = 0; i < 28 && (await dot.isVisible()); i++) {
    await page.keyboard.press(modifier + '+z');
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  }
  await dot.waitFor({ state: 'hidden' });
  await status.getByText('已保存', { exact: true }).waitFor();
}

async function checkRecentPapers(app, page) {
  const root = join(work, '研究资料'.repeat(18), '试写项目.ZUFE');
  const title = '数字经济与区域创新能力研究';
  await page.evaluate(
    (papers) => localStorage.setItem('zufe.recent.v1', JSON.stringify(papers)),
    [
      { root: work, title: '普通文件夹' },
      { root: join(work, '.zufe'), title: '内部目录' },
      { root, title },
    ],
  );
  await page.reload();
  const recent = page.locator('.zt-recent > div');
  const entry = recent.locator('button').first();
  await entry.waitFor();
  assert.equal(await recent.count(), 1);
  await app.evaluate(({ dialog, ipcMain }, path) => {
    if (process.platform === 'win32') {
      ipcMain.removeHandler('zufe:workspace:choose');
      ipcMain.handleOnce('zufe:workspace:choose', () => path);
      return;
    }
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [path] };
    };
  }, work);
  await button(page, '打开论文').click();
  await page.getByRole('alert').filter({ hasText: '请选择后缀为 .zufe' }).waitFor();
  if (process.platform === 'win32')
    await app.evaluate(({ ipcMain }, file) => ipcMain.handle('zufe:workspace:choose', () => file), project);
  await button(page, '关闭提示').click();
  await entry.waitFor();
  assert.ok((await entry.getAttribute('title')).includes(title));
  assert.ok(
    await entry.evaluate((node) => {
      const title = node.firstElementChild;
      const folder = node.lastElementChild;
      return (
        title.scrollWidth <= title.clientWidth &&
        title.getBoundingClientRect().bottom < folder.getBoundingClientRect().top &&
        folder.scrollWidth > folder.clientWidth &&
        getComputedStyle(folder).direction === 'rtl'
      );
    }),
  );
  await button(page, '启动沙箱工作区').click();
  await page.locator('.zt-sandbox-label').waitFor();
  await button(page, '退出沙箱').click();
  await recent.waitFor();
  // Exit immediately, even if the first PDF has not arrived yet. The page
  // error listener also checks for rejected worker promises after unmount.
  await button(page, '启动沙箱工作区').click();
  await button(page, '退出沙箱').press('Enter');
  await recent.waitFor();
  assert.equal(await recent.count(), 1);
  assert.equal(await entry.locator('span').first().textContent(), title);
  await button(recent, '从最近打开中移除').click();
  await recent.waitFor({ state: 'detached' });
  console.log('PASS 拒绝普通文件夹，最近论文只显示 .zufe 工作区，移除列表项后仍可新建论文');
}

// The recovery copy is debounced. Wait for its contents, not a fixed number of frames.
async function checkDraft(expected = sentence) {
  const dir = join(profile, 'drafts');
  for (let i = 0; i < 100; i++) {
    const files = await readdir(dir).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const file of files.filter((file) => file.endsWith('.json'))) {
      const draft = JSON.parse(await readFile(join(dir, file), 'utf8'));
      assert.ok(!Object.hasOwn(draft.paper, 'source'), '恢复草稿不应重复存储整个 Typst 项目');
      if (draft.paper.chapters.some((c) => c.text.includes(expected))) return;
    }
    await delay(100);
  }
  assert.fail('关闭标签后没有找到含正文的本机草稿');
}

async function checkSaveBadge(page) {
  const dot = button(page, '保存').locator('.zt-save-dot');
  await dot.waitFor();
  assert.equal(await dot.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(245, 196, 81)');
  const icon = await button(page, '保存').locator('svg').boundingBox();
  const badge = await dot.boundingBox();
  assert.ok(Math.abs(badge.x + badge.width - icon.x - icon.width - 2) < 1);
  assert.ok(Math.abs(badge.y + badge.height - icon.y - icon.height - 2) < 1);
}

async function pdfPoint(sheet, needle, delta = 0, right = false, last = false) {
  return sheet.locator('.zp-text').evaluate(
    (layer, { needle, delta, right, last }) => {
      const start = last ? layer.textContent.lastIndexOf(needle) : layer.textContent.indexOf(needle);
      if (start < 0) throw new Error('预览中没有找到“' + needle + '”');
      let offset = start + delta;
      for (const span of layer.querySelectorAll('span[data-run]')) {
        if (offset >= span.textContent.length) {
          offset -= span.textContent.length;
          continue;
        }
        const range = new Range();
        range.setStart(span.firstChild, offset);
        range.setEnd(span.firstChild, offset + 1);
        const rect = range.getBoundingClientRect();
        return [rect.left + rect.width * (right ? 0.8 : 0.2), rect.top + rect.height / 2];
      }
      throw new Error('找不到目标文字');
    },
    { needle, delta, right, last },
  );
}

async function checkPdfLinks(page) {
  const pages = page.locator('.zp-pages');
  const status = page.locator('.zt-status');
  const dot = button(page, '保存').locator('.zt-save-dot');
  const line = '数字经济与区域差异。';
  await focusManuscriptEnd(page);
  await page.keyboard.insertText(line + '\n\n' + line);
  await dot.waitFor();
  await checkDraft(line);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await page.keyboard.down('Shift');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.up('Shift');
  const highlighted = () =>
    page.waitForFunction(
      () =>
        Array.from(CSS.highlights.get('zufe-pdf-selection') ?? [])
          .map((r) => r.toString())
          .join('') === '数字经济',
    );
  await highlighted();
  await pages.locator('..').getByTitle('放大', { exact: true }).click();
  await highlighted();
  const sheet = pages.locator('.zp-sheet').filter({ hasText: line });
  const first = await pdfPoint(sheet, line);
  const last = await pdfPoint(sheet, line, 3, true);
  const again = await pdfPoint(sheet, line, 2, false, true);
  const top = await pages.evaluate((node) => node.scrollTop);
  await page.mouse.click(...again);
  await status.getByText('行 3，列 3', { exact: true }).waitFor();
  await page.mouse.move(...first);
  await page.mouse.down();
  await page.mouse.move(...last, { steps: 8 });
  await page.mouse.up();
  await status.getByText('行 1，列 5', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.getSelection()?.toString()), '数字经济');
  assert.equal(await pages.evaluate((node) => node.scrollTop), top);
  await page.mouse.click(...again);
  await status.getByText('行 3，列 3', { exact: true }).waitFor();
  await undoToSaved(page);
  await pages.locator('..').getByTitle('适应宽度', { exact: true }).first().click();
  for (let i = 0; i < 80 && (await readdir(join(profile, 'drafts'))).some((x) => x.endsWith('.json')); i++)
    await delay(50);
  assert.ok(!(await readdir(join(profile, 'drafts'))).some((x) => x.endsWith('.json')));
  console.log('PASS PDF 双向选区、缩放、重复文字精确定位、保存黄点及撤销后清理恢复草稿');
}

async function edit(page, available) {
  const title = '教育数字化与大学生创新能力研究';
  await button(page, '新建论文').click();
  const dialog = page.getByRole('dialog', { name: '新建论文' });
  assert.doesNotMatch(await dialog.innerText(), /Git|版本管理/);
  await dialog.getByLabel('论文题目').fill(title);
  assert.doesNotMatch(await dialog.innerText(), /模板|检查更新|ZUFE-Thesis-Typst/);
  await button(dialog, '选择保存位置').click();
  const group = (n) => page.getByRole('region', { name: '源码编辑 ' + n });
  const tab = (n, name) => group(n).getByRole('tab', { name, selected: true, exact: true });
  const tree = page.getByRole('tree', { name: '论文大纲' });
  const item = (name) => tree.getByRole('treeitem', { name, exact: true });
  const status = page.locator('.zt-status');
  const lines = (n) => group(n).locator('.monaco-editor .view-lines');
  await tab(1, '1 引言').waitFor();
  assert.ok((await readFile(join(project, 'index.typ'), 'utf8')).includes(title));
  for (const file of ['typst.toml', '.zufe/lib.typ', '.zufe/src/document.typ']) {
    assert.deepEqual(
      await readFile(join(project, file)),
      await readFile(new URL('../resources/template/' + file, import.meta.url)),
    );
  }
  if (available) await checkPdfLinks(page);
  for (const mode of ['escape', 'outside', 'empty', 'select']) {
    await page.locator('.zt-command').click();
    const search = page.getByPlaceholder('搜索论文中的章节');
    await search.waitFor();
    if (mode === 'empty') await search.fill('不存在的标题');
    if (mode === 'outside') await page.mouse.click(38, 420);
    else if (mode === 'select') {
      await search.fill('引言');
      await page.keyboard.press('Enter');
    } else await page.keyboard.press('Escape');
    await search.waitFor({ state: 'hidden' });
    await tab(1, '1 引言').waitFor();
  }
  await status.getByText('已保存', { exact: true }).waitFor();
  const before = await readFile(intro, 'utf8');
  await lines(1).click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home');
  await page.keyboard.insertText(manuscript);
  await status.getByText('未保存', { exact: true }).waitFor();
  const invalid = join(work, '普通文件.zufe');
  await writeFile(invalid, '同名后缀的单个文件');
  await app.evaluate(({ app }, file) => app.emit('open-file', { preventDefault() {} }, file), invalid);
  await page.getByRole('alert').filter({ hasText: '找不到有效的论文工作区' }).waitFor();
  assert.equal(await button(page, '放弃修改').count(), 0);
  await button(page, '关闭提示').click();
  assert.equal(await readFile(intro, 'utf8'), before);
  await status.getByText('未保存', { exact: true }).waitFor();
  console.log('PASS 无效的 .zufe 文件不能触发放弃草稿，已打开的论文仍可编辑');
  await checkSaveBadge(page);
  await page.locator('.zt-tab[data-active=true] [data-state=dirty]').waitFor();
  assert.equal(
    await page
      .locator('.zt-tab[data-active=true] [data-state=dirty]')
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(230, 182, 76)',
  );

  const heading = '1.1.1 研究思路';
  await item(heading).waitFor();
  assert.equal(await item(heading).getAttribute('aria-level'), '3');
  await button(tree, '折叠研究背景').click();
  await item(heading).waitFor({ state: 'hidden' });
  await button(tree, '展开研究背景').click();
  await item(heading).click();
  await status.getByText('行 5，列 1', { exact: true }).waitFor();
  await button(group(1).getByRole('navigation', { name: '当前位置' }), heading).waitFor();

  await button(group(1), '向右拆分编辑器').click();
  await tab(2, '1 引言').waitFor();
  await lines(2).filter({ hasText: sentence }).waitFor();
  // Verify the two views share a single live buffer. Insert a reference from
  // the keyboard, accept the suggestion and leave it in the saved manuscript.
  await lines(2).click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('相关内容见');
  await page.keyboard.type('@');
  const chooser = page.getByRole('listbox', { name: '插入引用' });
  await chooser.waitFor();
  await page.keyboard.insertText('引言q');
  await chooser.locator('.zt-refs-empty').waitFor();
  await page.keyboard.press('Backspace');
  await chooser.locator('[data-key="sec-introduction"]').waitFor();
  await page.keyboard.press('Space');
  await chooser.waitFor({ state: 'hidden' });
  for (let i = 0; i < '@引言 '.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('@');
  await page.keyboard.insertText('引');
  await page.keyboard.insertText('言');
  await chooser.locator('[data-key="sec-introduction"]').waitFor();
  await page.keyboard.press('Enter');
  await chooser.waitFor({ state: 'hidden' });
  await lines(1)
    .filter({ hasText: /相关内容见\s@引言/ })
    .waitFor();
  await item('摘要').click();
  await tab(2, '摘要').waitFor();
  await tab(1, '1 引言').waitFor();
  await button(group(1), '关闭 1 引言').click();
  await group(2).waitFor({ state: 'detached' });
  await tab(1, '摘要').waitFor();
  await button(group(1), '关闭 1 引言').click();
  await page.getByRole('tab', { name: '1 引言' }).waitFor({ state: 'detached' });
  await status.getByText('未保存', { exact: true }).waitFor();
  await checkDraft();
  assert.equal(await readFile(intro, 'utf8'), before, '关闭未保存的标签不应改写论文');

  await item(heading).click();
  await tab(1, '1 引言').waitFor();
  await lines(1).filter({ hasText: sentence }).waitFor();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await status.getByText('已保存', { exact: true }).waitFor();
  const saved = await readFile(intro, 'utf8');
  assert.match(saved, /^=== 研究思路/m);
  assert.ok(saved.includes(sentence));
  assert.match(saved, /相关内容见\s@sec-/);
  await status.getByText('行 5，列 1', { exact: true }).waitFor();
  assert.deepEqual(
    (await readdir(join(profile, 'drafts'))).filter((name) => name.endsWith('.json')),
    [],
  );
  console.log('PASS 新建、中文正文、大纲定位、分栏与标签关闭、草稿保护、手动保存');
}

async function checkChapters(page) {
  const tree = page.getByRole('tree', { name: '论文大纲' });
  const row = (name) => tree.getByRole('treeitem', { name, exact: true }).locator(':scope > .zt-outline-row');
  const article = join(project, 'article');
  const existing = new Set(await readdir(article));
  const index = () => readFile(join(project, 'index.typ'), 'utf8');
  const save = async () => {
    const status = page.locator('.zt-status');
    await status.getByText('未保存', { exact: true }).waitFor();
    await button(page, '保存').click();
    await status.getByText('已保存', { exact: true }).waitFor();
  };
  const outside = tree.locator('[data-section=outside]');
  await button(outside, '未进入文章').click();
  await button(outside, '新建章节').click();
  await page.getByPlaceholder('无需填写编号').fill('调查分析');
  await button(page, '创建').click();
  await row('调查分析').waitFor();
  await page.locator('.zt-tab[data-active=true] [data-state=added]').waitFor();
  assert.equal(
    await page
      .locator('.zt-tab[data-active=true] [data-state=added]')
      .evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgb(86, 200, 129)',
  );
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.insertText('暂不纳入正文的内容。');
  await save();
  const additions = (await readdir(article)).filter((file) => !existing.has(file));
  assert.equal(additions.length, 1);
  const [file] = additions;
  assert.match(await readFile(join(article, file), 'utf8'), /暂不纳入正文的内容/);
  assert.ok(!(await index()).includes(file));
  await button(page, '打开论文').click();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await row('调查分析').click();
  await page.locator('.monaco-editor .view-lines').filter({ hasText: '暂不纳入正文的内容' }).waitFor();
  await row('调查分析').dragTo(row('1 引言'), { targetPosition: { x: 76, y: 21 } });
  await row('2 调查分析').waitFor();
  await save();
  assert.equal((await index()).split(file).length, 2);
  console.log('PASS 编辑未加入的章节、重开论文、拖入正文、自动编号');
}

async function checkResources(page, available) {
  const status = page.locator('.zt-status');
  assert.equal(await button(page, '历史版本').count(), 0);
  assert.ok(!(await readdir(project)).includes('.git'));

  const row = page.getByRole('treeitem', { name: '2 调查分析', exact: true }).locator(':scope > .zt-outline-row');
  for (const saved of [false, true]) {
    await row.click({ button: 'right' });
    await button(page.getByRole('dialog'), '删除').click();
    await button(page.getByRole('dialog', { name: /删除「2 调查分析」/ }), '删除').click();
    await row.waitFor({ state: 'hidden' });
    if (saved) {
      await button(page, '保存').click();
      await status.getByText('已保存', { exact: true }).waitFor();
    }
    await button(page, '撤销删除').click();
    await row.waitFor();
    await button(page, '保存').click();
    await status.getByText('已保存', { exact: true }).waitFor();
  }
  await row.click();
  await page.locator('.monaco-editor .view-lines').filter({ hasText: '暂不纳入正文的内容' }).waitFor();
  console.log('PASS 撤销保存前、保存后的章节删除并恢复正文和顺序');

  await focusManuscriptEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText(
    '测试 $Typst$、$TeX$ 和 $x_1$。H~2~O 和 m^2^。[^1]\n\n[^1]: 完整脚注内容。\n\n后段。',
  );
  const source = page.locator('.monaco-editor .view-lines');
  await source.filter({ hasText: '$Typst$' }).waitFor();
  assert.equal(await source.locator('.katex').count(), 0);
  await source.getByText('$Typst$', { exact: true }).first().hover();
  await page.locator('.zt-formula-popup .katex').waitFor();
  await page.mouse.move(15, 150);
  await page.locator('.zt-formula-popup').waitFor({ state: 'hidden' });
  // Normalizing a named footnote moves its definition below the last paragraph.
  // The next block must go after that paragraph without splitting the footnote.
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  await status.getByText('行 5，列 4', { exact: true }).waitFor();
  await button(page, '代码').click();
  await button(page, '新建代码').click();
  await page.getByPlaceholder('例如 数据清洗步骤').fill('课堂示例');
  await page.getByPlaceholder('在这里粘贴或输入代码').fill('print("$literal$")');
  await button(page, '添加代码').click();
  await button(page, '预览代码 课堂示例').waitFor();
  assert.doesNotMatch(await source.innerText(), /课堂示例/);
  await focusManuscriptEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('{@');
  await page.getByRole('option', { name: '插入代码 @课堂示例' }).click();
  const item = page.locator('[data-section=manuscript] .zt-resource-link').filter({ hasText: '课堂示例' });
  await item.waitFor();
  await source.filter({ hasText: '{@课堂示例}' }).waitFor();
  await page
    .locator('.zt-caption-hint')
    .filter({ hasText: /^题注：/ })
    .waitFor();
  assert.doesNotMatch(await source.innerText(), /lst-|\$literal\$/);
  await page.locator('.zt-caption-link').filter({ hasText: '点此进行设置' }).first().waitFor();
  assert.doesNotMatch(await item.innerText(), /第\s*\d+\s*行/);
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  await button(page, '打开论文').click();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await button(page, '代码').click();
  await item.click();
  await source.filter({ hasText: '完整脚注内容。' }).waitFor();
  await source.filter({ hasText: '$Typst$、$TeX$' }).waitFor();
  await button(page, '公式').click();
  assert.equal(await page.locator('[data-section=library]').count(), 0);
  assert.equal(await page.locator('.zt-equation-preview .katex').count(), 0);
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n$$x_1^2$$');
  await source.filter({ hasText: '{@公式1}' }).waitFor();
  await page.locator('.zt-equation-preview .katex').waitFor();
  await button(page, '公式设置 公式1').click();
  const dialog = page.getByRole('dialog', { name: '公式设置' });
  await dialog.getByLabel('公式名称').fill('样本方差');
  const latex = dialog.getByLabel('LaTeX 源码');
  await latex.fill('x(');
  assert.ok(await button(dialog, '确定').isDisabled());
  await dialog.getByText(/圆括号/).waitFor();
  await latex.fill('\\frac{a}');
  await button(dialog, '确定').click();
  await dialog.getByRole('alert').filter({ hasText: '分子和分母' }).waitFor();
  await latex.fill('x_2^2');
  assert.equal(await dialog.getByRole('alert').count(), 0);
  await button(dialog, '确定').click();
  await source.filter({ hasText: '{@样本方差}' }).waitFor();
  await page.locator('.zt-caption-hint').filter({ hasText: '样本方差' }).waitFor();
  assert.doesNotMatch(await source.innerText(), /独立公式/);
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n');
  await page.keyboard.type('@');
  await page.keyboard.insertText('样本');
  for (const label of ['插入公式', '引用公式']) {
    const option = page.getByRole('option', { name: label + ' @样本方差' });
    await option.locator('.katex').waitFor();
    assert.equal(await option.locator('small').innerText(), label);
  }
  if (available) await page.locator('.zt-stale').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.locator('.zt-stale').waitFor();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n见 @样本方差。');
  await source.getByText('@样本方差', { exact: true }).last().hover();
  await page.locator('.zt-reference-popup[data-kind="equation"] .katex').waitFor();
  await page.mouse.move(15, 150);
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  console.log('PASS 公式预览与编辑、代码围栏保存与重开');
}

async function checkPictures(page) {
  await button(page, '图片').click();
  await page.locator('.zt-gallery input[type=file]').setInputFiles({
    name: 'workflow.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><rect width="60" height="40"/></svg>',
    ),
  });
  await button(page.getByRole('dialog'), '导入').click();
  const picture = button(page, '预览图片 workflow');
  await picture.locator('.zt-unused').waitFor();
  await picture.click();
  await page.getByRole('dialog', { name: /图片预览/ }).waitFor();
  await page.keyboard.press('Escape');
  const lines = page.locator('.monaco-editor .view-lines');
  assert.doesNotMatch(await lines.innerText(), /@fig-workflow/);
  await focusManuscriptEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('@');
  await page.getByRole('option', { name: '插入图片 @workflow' }).click();
  await page.locator('[data-section=manuscript] .zt-resource-link').first().waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('见 @workflow。');
  await picture.click({ button: 'right' });
  const dialog = page.getByRole('dialog', { name: '图片设置' });
  await dialog.getByLabel('图片名称').fill('研究流程');
  assert.equal(await dialog.getByLabel('引用名', { exact: true }).count(), 0);
  await button(dialog, '确定').click();
  await button(page, '预览图片 研究流程').waitFor();
  await lines.filter({ hasText: '{@研究流程}' }).waitFor();
  await page.locator('.zt-caption-hint').filter({ hasText: '图注：' }).waitFor();
  await page.locator('.zt-caption-link').last().click();
  const caption = page.getByRole('dialog', { name: '编辑图注' });
  await caption.getByLabel('图注', { exact: true }).fill('研究流程示意图');
  const width = caption.getByLabel('图片宽度', { exact: true });
  const textRect = await caption.getByLabel('图注', { exact: true }).boundingBox();
  const widthRect = await caption.locator('.zt-percent').boundingBox();
  assert.ok(textRect.x + textRect.width < widthRect.x);
  assert.ok(Math.abs(textRect.y - widthRect.y) < 1 && Math.abs(textRect.height - widthRect.height) < 1);
  assert.equal(await width.inputValue(), '100');
  assert.equal(await caption.getByRole('slider').count(), 0);
  const up = button(caption, '增大图片宽度'),
    down = button(caption, '减小图片宽度');
  assert.ok(await up.isDisabled());
  const top = await up.boundingBox(),
    bottom = await down.boundingBox(),
    field = await width.boundingBox();
  assert.ok(
    top.y >= field.y && top.y + top.height <= bottom.y && bottom.y + bottom.height <= field.y + field.height,
  );
  await down.click();
  assert.equal(await width.inputValue(), '99');
  await width.fill('1');
  assert.ok(await down.isDisabled());
  await up.click();
  assert.equal(await width.inputValue(), '2');
  await width.fill('50');
  await width.press('ArrowUp');
  assert.equal(await width.inputValue(), '51');
  await width.press('ArrowDown');
  assert.equal(await width.inputValue(), '50');
  await width.fill('');
  await width.blur();
  assert.equal(await width.inputValue(), '50');
  for (const typo of ['-1', '0%', '101%', '太宽了', '8cm', '75%%', '50px', '75.1']) {
    await width.fill(typo);
    assert.equal(await width.inputValue(), '50');
    assert.ok(await button(caption, '确定').isEnabled());
  }
  await width.fill('７５％');
  assert.equal(await width.inputValue(), '75');
  await width.fill('200');
  assert.equal(await width.inputValue(), '75');
  await button(caption, '确定').click();
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const article = join(project, 'article');
  const bodies = await Promise.all((await readdir(article)).map((name) => readFile(join(article, name), 'utf8')));
  const edited = bodies.find((s) => s.includes('assets/研究流程.svg'));
  assert.ok(edited);
  assert.equal(edited.split('fig-workflow').length - 1, 2);
  assert.ok(edited.includes('研究流程示意图'));
  assert.ok(edited.includes('width: 75%'));
  await page.locator('.zt-caption-link').last().click();
  assert.equal(await width.inputValue(), '75');
  await width.fill('100');
  assert.ok(await up.isDisabled());
  await button(caption, '取消').click();
  await page.locator('.zt-caption-link').last().click();
  assert.equal(await width.inputValue(), '75');
  await button(caption, '取消').click();
  assert.ok((await readdir(join(project, 'assets'))).includes('研究流程.svg'));
  console.log('PASS 导入、预览、插图、中文名称与图注、宽度校验和取消、内部引用兼容');
}

async function checkTables(page) {
  await button(page, '表格').click();
  await button(page, '新建表格').click();
  const modal = page.getByRole('dialog');
  // Select B2 as soon as the imported rows appear, before the next paint.
  await modal.evaluate((dialog) => {
    const observer = new MutationObserver(() => {
      const cell = dialog.querySelector('input[aria-label="B2"]');
      if (cell?.value !== '57') return;
      observer.disconnect();
      cell.focus();
    });
    observer.observe(dialog, { childList: true, attributes: true, subtree: true });
  });
  await modal.locator('input[type=file]').setInputFiles({
    name: '调查结果.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('项目,人数\n本科生,57\n研究生,26'),
  });
  await modal.getByText('2 行数据 · 2 列').waitFor();
  assert.equal(await modal.getByLabel('引用名').count(), 0);
  const cell = modal.getByLabel('B2', { exact: true });
  assert.equal(await cell.inputValue(), '57');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(await cell.evaluate((input) => document.activeElement === input), '导入后焦点应留在刚选中的 B2');
  await cell.fill('59');
  assert.equal(await modal.getByLabel('A1', { exact: true }).inputValue(), '项目');
  assert.equal(await cell.inputValue(), '59');
  await button(modal, '加列').click();
  await modal.getByLabel('C2', { exact: true }).waitFor();
  await button(modal, '撤销').click();
  await modal.getByLabel('A2', { exact: true }).dragTo(modal.getByLabel('B3', { exact: true }));
  assert.equal(await modal.locator('td[data-selection=true]').count(), 4);
  await button(modal, '右对齐').click();
  await button(modal, '添加到表格库').click();
  const preview = button(page, '预览表格 调查结果');
  await preview.locator('.zt-unused').waitFor();
  await preview.click();
  await modal.getByRole('cell', { name: '59' }).waitFor();
  await button(modal, '关闭').last().click();
  const lines = page.locator('.monaco-editor .view-lines');
  assert.doesNotMatch(await lines.innerText(), /@tbl-survey/);
  await focusManuscriptEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('@');
  await page.keyboard.insertText('调查结');
  await page.getByRole('option', { name: /插入表格.*@调查结果/ }).click();
  await page.keyboard.insertText('\n\n见 @调查结果。');
  const entry = page.locator('[data-section=manuscript] .zt-resource-link').first();
  await entry.waitFor();
  assert.match(await entry.innerText(), /2 调查分析/);
  assert.doesNotMatch(await entry.innerText(), /第\s*\d+\s*行/);
  const hint = await entry.getAttribute('title');
  assert.match(hint, /单击转到.*2 调查分析/);
  assert.doesNotMatch(hint, /[·@]|第\s*\d+\s*行/);
  await page.locator('.zt-caption-hint').filter({ hasText: '表注：' }).waitFor();
  await button(page, '编辑表注 调查结果').click();
  await modal.getByLabel('表注', { exact: true }).fill('各组人数');
  await button(modal, '确定').click();
  await button(page, '表格设置 调查结果').click();
  await modal.getByLabel('表格名称').fill('调查人数');
  await button(modal, '确定').click();
  await focusManuscriptEnd(page);
  await lines.getByText('@调查人数', { exact: true }).last().hover();
  await page.locator('.zt-reference-popup[data-kind="table"] table').getByText('59').waitFor();
  await page.mouse.move(15, 150);
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const data = JSON.parse(await readFile(join(project, 'assets', 'zufe-tables.json'), 'utf8'));
  assert.equal(data.tables[0].name, '调查人数');
  const key = data.tables[0].key;
  const article = join(project, 'article');
  const bodies = await Promise.all((await readdir(article)).map((name) => readFile(join(article, name), 'utf8')));
  const edited = bodies.find((s) => s.includes('<' + key + '>'));
  assert.ok(edited?.includes('各组人数') && edited.includes('59') && edited.includes('@' + key));
  assert.doesNotMatch(edited, /@调查人数/);
  await button(page, '打开论文').click();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await button(page, '表格').click();
  await button(page, '编辑表注 各组人数').waitFor();
  await button(page, '预览表格 调查人数').click();
  await modal.getByRole('cell', { name: '59' }).waitFor();
  await button(modal, '关闭').last().click();
  // Dispatch the clipboard payload directly, without touching the system clipboard.
  await focusManuscriptEnd(page);
  await page
    .locator('.monaco-editor textarea')
    .first()
    .evaluate((el) => {
      const data = new DataTransfer();
      data.setData(
        'text/plain',
        '项目\t人数\n' + Array.from({ length: 101 }, (_, i) => '组' + i + '\t' + i).join('\n'),
      );
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    });
  await modal.getByLabel('表格名称').fill('分组统计');
  await button(modal, '下一页数据').click();
  assert.equal(await modal.getByLabel('B102', { exact: true }).inputValue(), '100');
  await button(modal, '插入表格').click();
  await lines.filter({ hasText: '{@分组统计}' }).waitFor();
  await button(page, '预览表格 分组统计').waitFor();
  console.log('PASS 表格导入、网格编辑与撤销、插入与引用、多格对齐、单独改表注、改名、悬浮预览、重开及粘贴大表');
}

async function checkExportActions(app, page, toast) {
  // Exercise the real export, notification and IPC. Stop at the OS boundary
  // so a smoke run cannot leave a PDF reader or a file manager window open.
  await app.evaluate(({ shell }) => {
    const calls = (globalThis.pdfActions = []);
    shell.openPath = async (path) => {
      calls.push(['open', path]);
      return '';
    };
    shell.showItemInFolder = (path) => calls.push(['reveal', path]);
  });
  const open = button(toast, '打开 PDF');
  const reveal = button(toast, '打开所在文件夹');
  assert.equal(await toast.locator('.zt-export-file').getAttribute('title'), output);
  assert.ok(
    await open.evaluate((node) => {
      const css = getComputedStyle(node);
      const [r, g, b] = css.backgroundColor.match(/\d+/g).map(Number);
      return css.color === 'rgb(255, 255, 255)' && b > g && g > r;
    }),
  );
  await open.click();
  await reveal.click();
  await page.waitForFunction(() => !document.querySelector('.zt-export-buttons button:disabled'));
  assert.deepEqual(await app.evaluate(() => globalThis.pdfActions), [
    ['open', output],
    ['reveal', output],
  ]);
  assert.ok(await page.evaluate((path) => window.thesisPdf.action(path, 'open'), join(work, 'other.pdf')));
  await rm(output);
  await open.click();
  await toast
    .getByRole('alert')
    .filter({ hasText: /已移动或删除/ })
    .waitFor();
  assert.equal(await app.evaluate(() => globalThis.pdfActions.length), 2);
  await app.evaluate(({ dialog }) => {
    globalThis.pickDestination = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  const start = button(page, '导出 PDF');
  await start.click();
  await toast.waitFor({ state: 'detached' });
  await page.waitForFunction(() => !document.querySelector('[data-guide="export"]').disabled);
  assert.ok(await page.evaluate((path) => window.thesisPdf.action(path, 'reveal'), output));
  await app.evaluate(
    ({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    },
    join(work, '论文.txt'),
  );
  await start.click();
  await page.locator('.zt-toast[role="alert"]').waitFor();
  assert.equal(await toast.innerText(), '请使用 .pdf 文件名。');
  assert.equal(await open.count(), 0);
  await button(toast, '关闭提示').click();
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = globalThis.pickDestination;
  });
  console.log('PASS 导出通知的打开 PDF、定位文件、拦截无关路径、文件移动、取消与无效扩展名');
}

async function checkPdf(app, page, available) {
  if (!available) {
    await button(page.locator('.zt-status'), '下载缺失字体').waitFor();
    await button(page, '论文检查').click();
    await page
      .getByRole('dialog')
      .getByText(/缺少 .*字体/)
      .waitFor();
    await button(page.getByRole('dialog'), '关闭').click();
    console.log('PASS 缺字体提示。未指定 ZUFE_FONT_PATH，跳过 PDF 预览与导出。');
    return;
  }
  await page.locator('.zt-pdf .zp-sheet canvas').first().waitFor();
  await button(page, '导出 PDF').click();
  const toast = page.locator('.zt-toast');
  await toast.waitFor();
  assert.match(await toast.innerText(), /已导出/);
  const pdf = await readFile(output);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.subarray(-32).toString(), /%%EOF\s*$/);
  await checkExportActions(app, page, toast);
  const heading = page.getByRole('treeitem', { name: '1.1.1 研究思路', exact: true });
  await heading.locator(':scope > .zt-outline-row').click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.insertText('。首次定位。');
  await page.waitForFunction(() => Number(document.querySelector('.zp-preview input').value) > 1);
  const expected = await page.getByLabel('跳转到页', { exact: true }).inputValue();
  await page.locator('.zp-pages').hover();
  await page.mouse.wheel(0, -100000);
  await page.waitForFunction(() => document.querySelector('.zp-preview input').value === '1');
  await page.keyboard.insertText('返回编辑位置。');
  await page.waitForFunction((n) => document.querySelector('.zp-preview input').value === n, expected);
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.match(await readFile(intro, 'utf8'), /返回编辑位置/);
  console.log('PASS 渲染预览、导出 PDF、从封面跟随正文再次编辑');
}

async function checkAboutAndSyntax(app, page) {
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  const openSettings = () => button(page.getByRole('navigation', { name: '论文工具' }), '设置').click();
  await openSettings();
  await button(settings, '关于').click();
  await settings.getByText('Copyright © 2026 Xinlei Zhou').waitFor();
  const { version } = JSON.parse(await readFile(new URL('../desktop/package.json', import.meta.url), 'utf8'));
  await settings.getByText(version, { exact: true }).waitFor();
  assert.doesNotMatch(await settings.innerText(), /模板|检查更新|ZUFE-Thesis-Typst/);
  if (executablePath) {
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), version);
    await button(settings, '检查更新').click();
    await settings.getByText('暂时无法更新，稍后将自动重试').waitFor();
    assert.equal(await button(settings, '下载安装包').count(), 0);
  }
  assert.equal(await button(settings, '重新运行新手教程').count(), 0);
  await button(settings, '关闭').click();
  await button(page, '文献').click();
  await button(page, '粘贴').click();
  await page.getByLabel('BibTeX 文献', { exact: true }).fill('@misc{gateA,title={Sample},year={2025}}');
  await button(page.getByRole('dialog'), '导入').click();
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n## 样本\n\n**重点** 参见 @gateA。');
  // Monaco paints decorations before tokenization finishes and replaces the
  // spans. Check all three final colors in the same animation frame.
  await page.waitForFunction(() => {
    const dark = document.querySelector('.zt-workspace').dataset.dark === 'true';
    const blue = dark ? 'rgb(86, 156, 214)' : 'rgb(0, 0, 128)';
    const pink = dark ? 'rgb(245, 156, 204)' : 'rgb(174, 41, 108)';
    const tokens = Array.from(document.querySelectorAll('.monaco-editor .view-lines span'));
    const matches = (text, color, selector = 'span') =>
      tokens.some(
        (node) =>
          !node.childElementCount &&
          node.matches(selector) &&
          node.textContent.includes(text) &&
          getComputedStyle(node).color === color,
      );
    return matches('##', blue) && matches('**重点**', blue) && matches('@gateA', pink, '.zt-citation-token');
  });
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.match(await readFile(intro, 'utf8'), /gateA/);
  console.log('PASS 关于页、标题、加粗与引用配色');
}

async function checkBibliographySelection(page) {
  await button(page, 'BibTeX 源码').click();
  await focusManuscriptEnd(page);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await page.waitForFunction(() =>
    Array.from(CSS.highlights.get('zufe-pdf-selection') ?? [])
      .map((range) => range.toString())
      .join('')
      .includes('Sample'),
  );
  const sheet = page.locator('.zp-sheet').filter({ hasText: 'Sample' });
  const coordinate = await pdfPoint(sheet, 'Sample', 3);
  await page.mouse.click(...coordinate);
  await page.locator('.zt-status').getByText('行 1，列 7', { exact: true }).waitFor();
  await button(page, '关闭 references.bib').click();
  await page.getByRole('tab', { name: '1 研究缘起', exact: true }).click();
  console.log('PASS 从文献源码定位到排版条目，再从 PDF 返回引用键');
}

async function checkBibRules(page, available) {
  const open = button(page, '自动检查');
  if (!(await open.isVisible())) await button(page, '文献').click();
  await button(page, '粘贴').click();
  const paste = page.getByRole('dialog', { name: '粘贴 BibTeX 文献' });
  const icon = '.zt-dialog-title h2 > svg[aria-hidden=true]';
  const libraryIcon = await paste.locator(icon).getAttribute('class');
  assert.ok(libraryIcon);
  const input = paste.getByLabel('BibTeX 文献', { exact: true });
  await input.fill('@book{probeBook,title={本草纲目} author={李时珍}}');
  await button(paste, '导入').click();
  assert.match(await paste.getByRole('alert').innerText(), /第 1 行.*逗号/);
  await input.fill(
    '@book{probeBook,title={本草纲目},author={李时珍},year={1596}}\n\n' +
      '@online{probeWeb,title={浙江财经大学},url={https://www.zufe.edu.cn}}',
  );
  await paste.getByRole('alert').waitFor({ state: 'detached' });
  await button(paste, '导入').click();
  const missing = page.locator('.zt-bib-missing');
  assert.equal(await missing.count(), 0);
  await open.click();
  const settings = page.getByRole('dialog', { name: '文献自动检查' });
  const check = (name) => settings.getByRole('checkbox', { name, exact: true });
  const search = settings.getByLabel('搜索文献类型');
  await search.fill('不存在的类型');
  await settings.getByText('未找到匹配的类型。').waitFor();
  await search.fill('@Book');
  await check('检查 book').check();
  assert.ok(await check('必填 publisher').isChecked());
  for (const field of ['author', 'title', 'year', 'publisher']) await check('必填 ' + field).uncheck();
  assert.ok(await button(settings, '确定').isDisabled());
  await button(settings, '恢复推荐').click();
  await check('必填 isbn').check();
  await check('必填 isbn').uncheck();
  await search.fill('');
  await check('检查 online').check();
  assert.equal(await settings.locator(icon).getAttribute('class'), libraryIcon);
  const row = settings.locator('.zt-bib-type').filter({ has: page.getByLabel('检查 online') });
  const rowButton = row.getByRole('button');
  const background = (node) => node.evaluate((el) => getComputedStyle(el).backgroundColor);
  const activeColor = await background(row);
  await rowButton.hover();
  await rowButton.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  assert.equal(await background(rowButton), 'rgba(0, 0, 0, 0)', '文字按钮不应叠加第二层悬停背景');
  assert.equal(await background(row), activeColor);
  await check('检查 online').hover();
  assert.equal(await background(row), activeColor);
  assert.ok(await check('必填 urldate').isChecked());
  await button(settings, '确定').click();
  await missing.filter({ hasText: '缺少出版者' }).waitFor();
  await missing.filter({ hasText: '缺少访问日期' }).waitFor();
  await open.click();
  await check('检查 book').uncheck();
  await button(settings, '取消').click();
  assert.equal(await missing.count(), 2);
  assert.equal(await page.locator('.zt-stale').count(), 0, '文献缺项不会阻止预览');
  const status = page.locator('.zt-status');
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  const file = join(project, 'references.bib');
  const partial = await readFile(file, 'utf8');
  const line = (prefix) => partial.split('\n').findIndex((row) => row.startsWith(prefix)) + 1;
  assert.ok(line('@online{probeWeb') > 0);
  await button(page, '导出 PDF').click();
  const problems = page.getByRole('dialog', { name: '论文检查' });
  const web = problems.getByRole('button').filter({ hasText: '@probeWeb' });
  assert.match(await web.innerText(), /访问日期.*urldate/);
  await web.click();
  await status.getByText('行 ' + line('@online{probeWeb') + '，列 1', { exact: true }).waitFor();
  await missing.filter({ hasText: '缺少出版者' }).click();
  await status.getByText('行 ' + line('@book{probeBook') + '，列 1', { exact: true }).waitFor();
  await focusManuscriptEnd(page);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
  await page.keyboard.insertText(
    partial
      .replace('probeBook,', 'probeBook,publisher={金陵本},')
      .replace('probeWeb,', 'probeWeb,urldate={2026-01-01},'),
  );
  await missing.first().waitFor({ state: 'detached' });
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  assert.match(await readFile(file, 'utf8'), /金陵本/);
  if (available) {
    await button(page, '导出 PDF').click();
    await page.locator('.zt-toast').filter({ hasText: '已导出' }).waitFor();
    assert.equal((await readFile(output)).subarray(0, 5).toString(), '%PDF-');
  }
  await page.reload();
  await button(page, '打开论文').first().click();
  await button(page, '文献').click();
  await open.click();
  assert.ok(await check('检查 book').isChecked());
  assert.ok(await check('检查 online').isChecked());
  await button(settings, '取消').click();
  assert.equal(await missing.count(), 0);
  console.log('PASS 文献导入纠错、按类型检查、缺项定位、补齐、保存及重启后保留设置');
}

async function checkTableLayout(app, page) {
  const modal = page.getByRole('dialog');
  const at = (address) => modal.getByLabel(address, { exact: true });
  const click = (label) => button(modal, label).click();
  const save = async () => {
    await button(page, '保存').click();
    await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  };
  await button(page, '表格设置 调查人数').click();
  await at('B1').click();
  await click('加列');
  await at('B1').dragTo(at('C1'));
  await click('合并单元格');
  await modal.locator('td[colspan="2"]').waitFor();
  await click('居中');
  await at('A2').click();
  await page.keyboard.press('Shift+ArrowDown');
  await click('合并单元格');
  assert.equal(await at('A2').inputValue(), '本科生 研究生');
  await click('拆分单元格');
  assert.equal(await at('A3').inputValue(), '');
  await click('撤销');
  await modal.locator('td[rowspan="2"]').waitFor();
  await click('撤销');
  assert.equal(await at('A3').inputValue(), '研究生');
  await at('A1').click();
  await click('下斜线');
  await at('A1 上方文字').fill('组别');
  for (const [key, label] of [
    ['Tab', 'A1 下方文字'],
    ['Tab', 'B1'],
    ['Tab', 'A2'],
    ['Shift+Tab', 'B1'],
  ]) {
    await page.keyboard.press(key);
    await page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, label);
  }
  await at('A1 上方文字').click();
  await click('上斜线');
  await click('无斜线');
  assert.equal(await at('A1').inputValue(), '项目 组别');
  await click('撤销');
  assert.equal(await at('A1 上方文字').inputValue(), '组别');
  await click('下斜线');
  await at('C2').fill('样本');
  await click('确定');
  await save();
  const data = JSON.parse(await readFile(join(project, 'assets', 'zufe-tables.json'), 'utf8'));
  assert.equal(data.tables[0].cells[0].diagonal.upper, '组别');
  assert.equal(data.tables[0].cells[1].colSpan, 2);
  // Hold the chooser open while the first chapter is already selected.
  // The old tab must not be mistaken for the newly loaded editor.
  await app.evaluate(({ dialog, ipcMain }, file) => {
    const gate = new Promise((resolve) => {
      globalThis.finishOpen = resolve;
    });
    if (process.platform === 'win32') {
      ipcMain.removeHandler('zufe:workspace:choose');
      ipcMain.handle('zufe:workspace:choose', async () => {
        await gate;
        return file;
      });
    } else {
      const choose = dialog.showOpenDialog;
      dialog.showOpenDialog = async (...args) => {
        dialog.showOpenDialog = choose;
        await gate;
        return choose(...args);
      };
    }
  }, project);
  const tableTool = page.locator('nav.zt-rail button[aria-label="表格"]');
  const point = await tableTool.boundingBox();
  assert.equal(await tableTool.getAttribute('aria-expanded'), 'true');
  await button(page, '打开论文').click();
  await page.locator('main.zt-row-body[inert]').waitFor({ state: 'attached' });
  await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
  assert.equal(await tableTool.getAttribute('aria-expanded'), 'true');
  await app.evaluate(() => globalThis.finishOpen());
  await page.getByRole('button', { name: '大纲', exact: true, expanded: true }).waitFor();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await button(page, '表格').click();
  await button(page, '预览表格 调查人数').click();
  await modal.locator('.zt-diagonal[data-direction="down"]').getByText('组别').waitFor();
  await modal.locator('th[colspan="2"]').waitFor();
  await click('编辑表格');
  assert.equal(await at('A1 下方文字').inputValue(), '项目');
  assert.equal(await at('B2').inputValue(), '59');
  await click('选择第 C 列');
  assert.equal(await modal.locator('td[data-selection=true]').count(), 5);
  await click('取消');
  console.log('PASS 表格合并、拆分、双向斜线、选择、撤销及跨会话预览');
}

// Scroll far enough to virtualize the page on which the drag started.
async function checkCrossPageSelection(page) {
  const view = page.locator('.zp-pages');
  const marker = '本节对录入的数据';
  const last = Number(await view.locator('.zp-sheet').filter({ hasText: marker }).getAttribute('data-page'));
  await page.locator('.zp-preview').getByTitle('显示整页', { exact: true }).click();
  const position = async (num) => {
    const sheet = view.locator('[data-page="' + num + '"]');
    await sheet.evaluate((el) => (el.parentElement.scrollTop = el.offsetTop - 16));
    await sheet.locator('.zp-text').waitFor();
    return sheet;
  };
  const first = await position(last - 2);
  const start = await pdfPoint(first, '受访者来自');
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move(start[0] + 30, start[1], { steps: 5 });
  const mid = await position(last - 1);
  await page.mouse.move(...(await pdfPoint(mid, '受访者来自')), { steps: 4 });
  const end = await position(last);
  await first.locator('canvas').waitFor({ state: 'detached' });
  const point = await pdfPoint(end, marker, 4, true);
  await page.mouse.move(...point, { steps: 4 });
  await page.mouse.up();
  await page
    .locator('.zt-status')
    .getByText(/行 [0-9]+，列 6$/)
    .waitFor();
  const selected = await page.evaluate(() => document.getSelection().toString().replace(/\s/g, ''));
  assert.ok(selected.startsWith('受访者来自') && selected.endsWith('本节对录入'));
  await page.mouse.click(...point);
  await first.locator('.zp-text').waitFor({ state: 'detached' });
  console.log('PASS 跨三页拖选保留起点，离屏画布和选区文字按需释放');
}

async function checkReadingPosition(page) {
  // Keep the paragraph far from the section bookmark. Checking just the final
  // page misses a jump to the bookmark and back in consecutive animation frames.
  const pages = page.locator('.zp-pages');
  const scroll = () => pages.evaluate((node) => node.scrollTop);
  await focusManuscriptEnd(page);
  await page.keyboard.insertText(
    '\n\n## 抽样复核\n\n' +
      Array.from(
        { length: 64 },
        (_, i) =>
          '第' +
          (i + 1) +
          '组受访者来自不同的地区。研究采用分层抽样法，核对各组受访者的基本信息、就业意向和问卷填报时间。',
      ).join('\n\n') +
      '\n\n本节对录入的数据进行第二次复核。',
  );
  await page.waitForFunction(() => Number(document.querySelector('.zp-preview input')?.value) >= 5);
  await delay(360);
  await pages.hover();
  await page.mouse.wheel(0, 46);
  await delay(160);
  const before = await scroll();
  assert.ok(before > 100);
  await pages.evaluate((node) => {
    node.dataset.start = String(node.scrollTop);
    node.dataset.movement = '0';
    node.onscroll = () => {
      node.dataset.movement = String(
        Math.max(Number(node.dataset.movement), Math.abs(node.scrollTop - Number(node.dataset.start))),
      );
    };
  });
  for (const letter of '补充调研内容') {
    await page.keyboard.insertText(letter);
    await delay(135);
  }
  await page.waitForFunction(() => !document.querySelector('.zt-status')?.innerText.includes('预览中'));
  await delay(300);
  const movement = await pages.evaluate((node) => {
    node.onscroll = null;
    return Number(node.dataset.movement);
  });
  assert.ok(movement <= 1, '可见行输入时 PDF 跳动了 ' + movement + ' 像素');
  await page.mouse.wheel(0, -100000);
  await page.waitForFunction(() => document.querySelector('.zp-preview input').value === '1');
  await page.keyboard.insertText('继续编辑。');
  await page.waitForFunction((y) => document.querySelector('.zp-pages').scrollTop >= y - 120, before);
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  console.log('PASS 手动微调滚动后连续输入，PDF 最大偏移 ' + movement + ' 像素，从封面返回实际编辑段落');
}

// Exercise a real, new Theia RPC session in this test profile. Only the
// loopback workbench socket is interrupted. The editor stays mounted.
async function captureConnection(page) {
  await page.addInitScript(() => {
    const sockets = new Set();
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        const url = new URL(this.url);
        if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname === '/socket.io/') {
          sockets.add(this);
          this.addEventListener('close', () => sockets.delete(this));
        }
      }
    };
    window.dropWorkbenchConnection = () => {
      const live = [...sockets].filter((socket) => socket.readyState === WebSocket.OPEN);
      for (const socket of live) socket.close();
      return live.length;
    };
  });
  await page.reload();
}

async function checkReconnect(page) {
  await page.evaluate(() => {
    const root = document.querySelector('.zt-pdf');
    window.sawStalePreview = false;
    window.previewObserver = new MutationObserver(() => {
      if (root.querySelector('.zt-stale')) window.sawStalePreview = true;
    });
    window.previewObserver.observe(root, { childList: true, subtree: true });
  });
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n断线前尚未保存。');
  assert.ok((await page.evaluate(() => window.dropWorkbenchConnection())) > 0);
  // Save while the transport is still down, then save again on its new channel.
  const saved = page.locator('.zt-status').getByText('已保存', { exact: true });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s');
  await saved.waitFor();
  assert.match(await readFile(intro, 'utf8'), /断线前尚未保存。/);
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('重连后继续编辑。');
  // An orphaned handshake listener surfaces on the second expired connection.
  assert.equal(await page.evaluate(() => window.dropWorkbenchConnection()), 1);
  await page.keyboard.insertText('再次断线仍可编辑。');
  await button(page, '保存').click();
  await saved.waitFor();
  assert.match(await readFile(intro, 'utf8'), /断线前尚未保存。重连后继续编辑。再次断线仍可编辑。/);
  assert.doesNotMatch(await page.locator('.zt-status').innerText(), /草稿保护失败|请先打开论文|reconnecting/);
  await page.waitForFunction(() => !document.querySelector('.zt-status').innerText.includes('预览中'));
  assert.equal(
    await page.evaluate(() => {
      window.previewObserver.disconnect();
      return window.sawStalePreview;
    }),
    false,
    '保存期间不应将旧预览请求的版本冲突显示给用户',
  );
  assert.ok(!(await readdir(project)).includes('.git'));
  console.log('PASS 连续两次断开后台连接后不丢失改动，保存结果写回原文件');
}

async function checkWritingHints(page) {
  const status = page.locator('.zt-status');
  const problems = page.getByRole('dialog', { name: '论文检查' });
  const stored = await readFile(intro, 'utf8');
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n##小节标题\n\n请核对 **加粗文字。\n\n资料 [@probeBook, @probeWeb]。');
  await page.locator('.monaco-editor .squiggly-warning').first().waitFor();
  await button(page, '论文检查').click();
  await problems.getByText(/标题标记后需要一个空格/).waitFor();
  await problems.getByText(/英文分号和空格/).waitFor();
  assert.equal(await page.locator('.zt-stale').count(), 0);
  const bold = problems.getByRole('button').filter({ hasText: '双星号' });
  const line = /第 (\d+) 行/.exec(await bold.innerText())[1];
  await bold.click();
  await status.getByText('行 ' + line + '，列 5', { exact: true }).waitFor();
  await undoToSaved(page);
  await page.locator('.monaco-editor .squiggly-warning').first().waitFor({ state: 'detached' });
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n@');
  const picker = page.getByRole('listbox', { name: '插入引用' });
  await picker.waitFor();
  assert.equal(await page.locator('.monaco-editor .squiggly-warning').count(), 0);
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await page.locator('.monaco-editor .squiggly-warning').first().waitFor();
  await undoToSaved(page);
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n$$\\frac{1}$$');
  await page.locator('.zt-stale').waitFor();
  await page.locator('.monaco-editor .view-lines').filter({ hasText: '\\frac{1}' }).waitFor();
  await button(page, '保存').click();
  const alert = page.locator('.zt-toast[role="alert"]').filter({ hasText: '分子和分母' });
  await alert.waitFor();
  assert.equal(await readFile(intro, 'utf8'), stored);
  await button(alert, '关闭提示').click();
  await focusManuscriptEnd(page);
  await undoToSaved(page);
  await page.locator('.zt-stale').waitFor({ state: 'detached' });
  await button(page, '论文检查').click();
  assert.doesNotMatch(await problems.innerText(), /双星号|英文分号|分子和分母|标题标记|请选择引用/);
  await button(problems, '关闭').click();
  console.log('PASS 正文警告定位、键入 @ 时暂缓提示、公式纠错、保护文件及撤销后清除标记');
}

async function checkProtectedParts(page) {
  const saved = page.locator('.zt-status').getByText('已保存', { exact: true });
  const item = (title) => page.getByRole('treeitem', { name: title, exact: true });
  const thanks = item('致谢');
  const input = page.locator('.zt-properties').getByLabel('论文类型');
  const open = async () => {
    await page.reload();
    await button(page, '打开论文').first().click();
    await saved.waitFor();
  };
  const path = join(project, 'article', 'acknowledgements.typ');
  const note = '感谢参与调研的同学';
  await open();
  await thanks.locator(':scope > .zt-outline-row').click();
  await focusManuscriptEnd(page);
  await page.keyboard.insertText(note + '。资料 [@probeWeb]。');
  await button(page, '向右拆分编辑器').click();
  await button(page, '属性').click();
  await input.selectOption('1');
  await page.getByText(/致谢已隐藏，内容已保留/).waitFor();
  assert.equal(await page.getByRole('tab', { name: '致谢' }).count(), 0);
  await button(page, '保存').click();
  await saved.waitFor();
  const preserved = await readFile(path, 'utf8');
  assert.ok(preserved.includes(note) && preserved.includes('@probeWeb'));
  assert.match(await readFile(join(project, 'index.typ'), 'utf8'), /report-style: 1/);
  await open();
  await item('结论').waitFor();
  assert.equal(await thanks.count(), 0);
  await page.locator('.zt-command').click();
  await page.getByPlaceholder('搜索论文中的章节').fill('致谢');
  assert.equal(await page.locator('.zt-quick [role=option]').count(), 0);
  await page.keyboard.press('Escape');
  await button(page, '文献').click();
  const entry = page.locator('.zt-entry').filter({ hasText: '@probeWeb' });
  await entry.hover();
  await button(entry, '删除文献').click();
  await button(page.getByRole('dialog'), '删除').click();
  await page.getByRole('alert').filter({ hasText: '「致谢」仍引用' }).waitFor();
  await entry.waitFor();
  await button(page, '属性').click();
  const anonymous = page.getByRole('switch', { name: '匿名稿' });
  await anonymous.check();
  await input.selectOption('0');
  await saved.waitFor();
  await open();
  assert.equal(await thanks.count(), 0);
  await button(page, '属性').click();
  await anonymous.uncheck();
  await saved.waitFor();
  await open();
  await thanks.locator(':scope > .zt-outline-row').click();
  await page.locator('.monaco-editor .view-lines').filter({ hasText: note }).waitFor();
  assert.equal(await readFile(path, 'utf8'), preserved);
  await open();
  console.log('PASS 分栏编辑致谢后切换专业实践与匿名稿，保护隐藏文献，重开恢复致谢原文');
}

async function checkExternalEdit(page) {
  const external = (await readFile(intro, 'utf8')) + '\n外部编辑器的更改。\n';
  await writeFile(intro, external);
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n当前窗口的改动。');
  await button(page, '保存').click();
  await page.locator('.zt-toast[role="alert"]').filter({ hasText: '其他地方修改' }).waitFor();
  await page.locator('.zt-status').getByText('未保存', { exact: true }).waitFor();
  assert.equal(await readFile(intro, 'utf8'), external);
  await page.locator('.monaco-editor .view-lines').filter({ hasText: '当前窗口的改动。' }).waitFor();
  console.log('PASS 真正的外部改动仍会拦截保存，保留磁盘文件和当前窗口输入');
}

let app, page;
try {
  let errors;
  ({ app, page, errors } = await launchDesktop({ profile, executablePath, project, output, fontDir }));
  await checkRecentPapers(app, page);
  await captureConnection(page);
  const available = await checkFonts(page, profile, fontDir);
  await checkManual(page, profile, available);
  await edit(page, available);
  for (const label of ['新建论文', '打开论文']) await button(page, label).locator('svg').waitFor();
  await checkPdf(app, page, available);
  await checkChapters(page);
  await checkResources(page, available);
  await button(page, '关闭 2 调查分析').click();
  await button(page, '关闭 1 引言').click();
  await button(page, '打开章节').waitFor();
  await button(page, '属性').click();
  const keyword = page.getByLabel('中文关键词', { exact: true });
  if (available) {
    const english = page.getByLabel('英文关键词', { exact: true });
    await keyword.fill('研');
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('.zp-text')).some((el) => el.textContent.includes('关键词：研')),
    );
    await page.keyboard.press('Enter');
    await english.fill('Edu');
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('.zp-text')).some((el) =>
        el.textContent.replace(/\s/g, '').includes('Keywords:Edu'),
      ),
    );
    await page.keyboard.press('Enter');
    await button(page, '移除 研').click();
    await button(page, '移除 Edu').click();
    await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
    assert.equal(await page.getByRole('tab').count(), 0);
    assert.doesNotMatch(await readFile(join(project, 'index.typ'), 'utf8'), /zufe:keywords/);
    console.log('PASS 无摘要正文时输入中英文关键词即可预览，清空后退回原布局');
  }
  await keyword.fill('invalid');
  await page.keyboard.press('Enter');
  const bad = page.locator('.zt-tag[aria-invalid=true]');
  await bad.waitFor();
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(modifier + '+z');
  await bad.waitFor({ state: 'hidden' });
  await page.keyboard.press(modifier + '+Shift+z');
  await bad.waitFor();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.match(await readFile(join(project, 'index.typ'), 'utf8'), /invalid/);
  await button(page, '移除 invalid').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.doesNotMatch(await readFile(join(project, 'index.typ'), 'utf8'), /invalid/);
  assert.equal(await page.getByRole('tab').count(), 0, '关键词自动保存不应重新打开摘要');
  await button(page, '大纲').click();
  await page
    .getByRole('treeitem', { name: '2 调查分析', exact: true })
    .locator(':scope > .zt-outline-row')
    .click();
  console.log('PASS 关键词校验、撤销重做与属性自动保存，关闭全部标签后保持空白');
  await checkPictures(page);
  await checkTables(page);
  await checkTableLayout(app, page);
  await button(page, '大纲').click();
  const firstChapter = page.getByRole('treeitem', { name: '1 引言', exact: true });
  await firstChapter.locator(':scope > .zt-outline-row').click({ button: 'right' });
  await button(page.getByRole('dialog'), '重命名').click();
  await page.getByPlaceholder('无需填写编号').fill('研究缘起');
  await button(page.getByRole('dialog'), '确定').click();
  const manuscript = page.locator('.monaco-editor .view-lines');
  await manuscript.filter({ hasText: '@研究缘起' }).waitFor();
  await focusManuscriptEnd(page);
  await page.keyboard.insertText('\n\n$$a^2+b^2$$');
  await page.keyboard.press(modifier + '+s');
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const result = await readFile(intro, 'utf8');
  assert.match(result, /研究缘起 <sec-introduction>/);
  assert.match(result, /@sec-introduction/);
  const blocks = JSON.parse(await readFile(join(project, 'assets', 'zufe-blocks.json'), 'utf8')).blocks;
  assert.ok(blocks.some((b) => b.source === 'a^2+b^2'));
  console.log('PASS 章节改名保留引用，快速保存也会收录独立公式');
  await checkAboutAndSyntax(app, page);
  if (available) {
    await checkBibliographySelection(page);
    await checkReadingPosition(page);
    await checkCrossPageSelection(page);
  }
  await checkReconnect(page);
  await checkBibRules(page, available);
  await checkWritingHints(page);
  await checkProtectedParts(page);
  await checkSandboxReturn(page, { profile, project, intro });
  await checkExternalEdit(page);
  const labels = await app.evaluate(
    ({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? [],
  );
  assert.deepEqual(
    labels.slice(1),
    process.platform === 'darwin' ? ['编辑', '窗口'] : [],
    '工作区不应加载开发者菜单',
  );
  assert.deepEqual(errors, [], '渲染进程出现未处理的错误');
} catch (error) {
  if (page && !page.isClosed()) {
    console.error(
      await page
        .locator('.zt-workspace')
        .innerText({ timeout: 1500 })
        .then((text) => (text.length > 2300 ? text.slice(0, 1300) + ' … ' + text.slice(-1000) : text))
        .catch(() => '未加载工作区'),
    );
  }
  throw error;
} finally {
  await closeDesktop(app);
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
