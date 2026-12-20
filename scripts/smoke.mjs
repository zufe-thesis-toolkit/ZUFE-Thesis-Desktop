// Usage: node scripts/smoke.mjs [packaged-executable]
// Set ZUFE_FONT_PATH to a licensed font directory to exercise import and PDF export.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron } from 'playwright-core';

const executablePath = process.argv[2] && resolve(process.argv[2]);
const fontDir = process.env.ZUFE_FONT_PATH && resolve(process.env.ZUFE_FONT_PATH);
const work = await mkdtemp(join(tmpdir(), 'zufe-smoke-'));
const profile = join(work, 'profile');
const project = join(work, '论文 ①');
const intro = join(project, 'article', 'introduction.typ');
const output = join(work, '论文 ①.pdf');
const sentence = '数字化转型对学生的影响有待进一步研究。';
const manuscript = '## 研究背景\n\n背景说明。\n\n### 研究思路\n\n' + sentence;
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

async function checkFonts(page) {
  await button(page.getByRole('navigation', { name: '论文工具' }), '设置').click();
  const dialog = page.getByRole('dialog', { name: '设置' });
  await button(dialog, '论文字体').click();
  await dialog.getByText('SimSun', { exact: true }).waitFor();
  const rows = dialog.locator('.zt-fonts .zt-row');
  assert.equal(await rows.count(), 10);
  assert.equal(await button(rows, '下载').count(), 5);
  const builtins = rows.filter({ has: page.locator('[aria-label="已内置"]') });
  assert.equal(await builtins.count(), 5);
  assert.equal(await builtins.filter({ hasText: 'Times New Roman' }).count(), 1);
  assert.equal(await builtins.locator('button,select').count(), 0);
  const song = dialog.getByLabel('SimSun 字体来源');
  assert.match(await song.locator('option:checked').innerText(), /^自动（.+）$/);
  const choose = async (name) => {
    await song.selectOption(name);
    await song.locator('option:checked[value="' + name + '"]').waitFor({ state: 'attached' });
    assert.equal(await song.inputValue(), name);
  };
  if (process.env.ZUFE_TEST_FONT_DOWNLOAD === '1') {
    await button(dialog, '下载全部').click();
    const result = dialog.getByRole('status').or(dialog.getByRole('alert'));
    assert.match(await result.innerText({ timeout: 240000 }), /已启用下载版/);
    assert.equal(await rows.locator('option[value="downloaded"]:checked').count(), 5);
    assert.equal(await button(rows, '重新下载').count(), 5);
    await choose('auto');
    await choose('downloaded');
    console.log('PASS 五种中文字体下载与切换、五种内置字体锁定');
  }
  if (fontDir) {
    await button(dialog, '导入字体').click();
    const result = dialog.getByRole('status').or(dialog.getByRole('alert'));
    assert.equal(await result.innerText(), '已导入字体。');
    assert.ok((await readdir(join(profile, 'fonts'))).length, '应在临时用户目录中找到导入的字体');
  }
  const missing = await rows.filter({ has: page.locator('[aria-label="缺少"]') }).allTextContents();
  if (fontDir) assert.deepEqual(missing, [], '请检查 ZUFE_FONT_PATH 是否包含所有论文字体');
  for (const font of missing) assert.match(font, /下载/);
  await button(dialog, '关闭').click();
  return missing.length === 0;
}

// The recovery copy is debounced. Wait for its contents, not a fixed number of frames.
async function checkDraft() {
  const dir = join(profile, 'drafts');
  for (let i = 0; i < 100; i++) {
    const files = await readdir(dir).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const file of files.filter((file) => file.endsWith('.json'))) {
      const draft = JSON.parse(await readFile(join(dir, file), 'utf8'));
      if (draft.paper.chapters.some((c) => c.text.includes(sentence))) return;
    }
    await delay(100);
  }
  assert.fail('关闭标签后没有找到含正文的本机草稿');
}

async function edit(page) {
  const title = '教育数字化与大学生创新能力研究';
  await button(page, '新建论文').click();
  const dialog = page.getByRole('dialog', { name: '新建论文' });
  await dialog.getByLabel('论文题目').fill(title);
  await button(dialog, '选择保存位置').click();
  const group = (n) => page.getByRole('region', { name: '源码编辑 ' + n });
  const tab = (n, name) => group(n).getByRole('tab', { name, selected: true, exact: true });
  const tree = page.getByRole('tree', { name: '论文大纲' });
  const item = (name) => tree.getByRole('treeitem', { name, exact: true });
  const status = page.locator('.zt-status');
  const lines = (n) => group(n).locator('.monaco-editor .view-lines');
  await tab(1, '1 引言').waitFor();
  assert.ok((await readFile(join(project, 'index.typ'), 'utf8')).includes(title));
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
  await page.locator('.zt-tab[data-active=true] [data-state=dirty]').waitFor();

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

async function checkHistoryAndResources(page) {
  const status = page.locator('.zt-status');
  const history = button(page, '历史版本');
  const pending = page.locator('.zt-history-icon[data-pending=true]');
  await pending.waitFor();
  await history.click();
  await page.getByPlaceholder('简述这次修改').fill('初稿');
  await button(page, '提交版本').click();
  await page.getByText('版本已记录', { exact: true }).waitFor();
  await button(page.getByRole('dialog'), '关闭').click();
  await page.locator('.zt-history-icon[data-pending=false]').waitFor();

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
    await history.click();
    await button(page, '撤销删除 调查分析').click();
    await page.getByText('已撤销文件改动。', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await row.waitFor();
    await status.getByText('已保存', { exact: true }).waitFor();
  }
  await row.click();
  await page.locator('.monaco-editor .view-lines').filter({ hasText: '暂不纳入正文的内容' }).waitFor();
  console.log('PASS 撤销保存前、保存后的章节删除并恢复正文和顺序');

  const end = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
  await page.locator('.monaco-editor .view-lines').click();
  await page.keyboard.press(end);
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
  await source.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(end);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('{@');
  await page.getByRole('option', { name: '插入代码 @课堂示例' }).click();
  const item = page.locator('[data-section=manuscript] .zt-resource-link').filter({ hasText: '课堂示例' });
  await item.waitFor();
  await source.filter({ hasText: '{@课堂示例}' }).waitFor();
  await source.locator('.zt-caption-hint').filter({ hasText: '代码题注：' }).waitFor();
  assert.doesNotMatch(await source.innerText(), /lst-|\$literal\$/);
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  await pending.waitFor();
  await history.click();
  await page.locator('.zt-pending').filter({ hasText: '当前改动未被版本化管理' }).waitFor();
  const articleFile = page.locator('.zt-change-file[data-path^="article/"]').first();
  const header = articleFile.locator('.zt-file-summary');
  const diff = articleFile.locator('.zt-file-diff');
  await diff.locator('[data-kind=add]').filter({ hasText: '$literal$' }).first().waitFor();
  await header.click();
  await diff.waitFor({ state: 'hidden' });
  await header.click();
  await diff.waitFor();
  await page.keyboard.press('Escape');
  await button(page, '打开论文').click();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await button(page, '代码').click();
  await item.click();
  await source.filter({ hasText: '完整脚注内容。' }).waitFor();
  await source.filter({ hasText: '$Typst$、$TeX$' }).waitFor();
  await button(page, '公式').click();
  assert.equal(await page.locator('[data-section=library]').count(), 0);
  assert.equal(await page.locator('.zt-equation-preview .katex').count(), 0);
  await source.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(end);
  await page.keyboard.insertText('\n\n$$x_1^2$$');
  await source.filter({ hasText: '{@公式1}' }).waitFor();
  await page.locator('.zt-equation-preview .katex').waitFor();
  await button(page, '公式设置 公式1').click();
  const dialog = page.getByRole('dialog', { name: '公式设置' });
  await dialog.getByLabel('公式名称').fill('样本方差');
  await dialog.getByLabel('LaTeX 源码').fill('x_2^2');
  await button(dialog, '确定').click();
  await source.filter({ hasText: '{@样本方差}' }).waitFor();
  await source.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(end);
  await page.keyboard.insertText('\n\n见 @样本方差。');
  await source.getByText('@样本方差', { exact: true }).last().hover();
  await page.locator('.zt-reference-popup[data-kind="equation"] .katex').waitFor();
  await page.mouse.move(15, 150);
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  console.log('PASS 历史提示、逐文件对比、公式预览与编辑、代码围栏保存与重开');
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
  await lines.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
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
  await lines.locator('.zt-caption-link').last().click();
  const caption = page.getByRole('dialog', { name: '编辑图注' });
  await caption.getByLabel('图注').fill('研究流程示意图');
  await button(caption, '确定').click();
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const article = join(project, 'article');
  const bodies = await Promise.all((await readdir(article)).map((name) => readFile(join(article, name), 'utf8')));
  const edited = bodies.find((s) => s.includes('assets/研究流程.svg'));
  assert.ok(edited);
  assert.equal(edited.split('fig-workflow').length - 1, 2);
  assert.ok(edited.includes('研究流程示意图'));
  assert.ok((await readdir(join(project, 'assets'))).includes('研究流程.svg'));
  console.log('PASS 导入、预览、插图、中文名称与题注、内部引用兼容');
}

async function checkTables(page) {
  await button(page, '表格').click();
  await button(page, '新建表格').click();
  const modal = page.getByRole('dialog');
  await modal.locator('input[type=file]').setInputFiles({
    name: '调查结果.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('项目,人数\n本科生,57\n研究生,26'),
  });
  await modal.getByText('2 行数据 · 2 列').waitFor();
  assert.equal(await modal.getByLabel('引用名').count(), 0);
  const cell = modal.getByLabel('B2', { exact: true });
  assert.equal(await cell.inputValue(), '57');
  await cell.fill('59');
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
  await lines.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('@');
  await page.keyboard.insertText('调查结');
  await page.getByRole('option', { name: /插入表格.*@调查结果/ }).click();
  await page.keyboard.insertText('\n\n见 @调查结果。');
  const entry = page.locator('[data-section=manuscript] .zt-resource-link').first();
  await entry.waitFor();
  assert.match(await entry.innerText(), /2 调查分析/);
  await button(page, '编辑表注 调查结果').click();
  await modal.getByLabel('表注', { exact: true }).fill('各组人数');
  await button(modal, '确定').click();
  await button(page, '表格设置 调查结果').click();
  await modal.getByLabel('表格名称').fill('调查人数');
  await button(modal, '确定').click();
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
  await lines.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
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

async function checkPdf(page, available) {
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

async function checkFirstLaunch(page) {
  const guide = page.getByRole('region', { name: '跟练引导' });
  await button(guide, '跳过教程').waitFor();
  await guide.locator('.zt-guide-ring').waitFor();
  const shade = guide.locator('.zt-guide-shade');
  assert.match(await shade.evaluate((el) => getComputedStyle(el).clipPath), /^path/);
  assert.equal(await guide.getByRole('progressbar').count(), 1);
  const outside = await button(page, '新建论文').boundingBox();
  const x = outside.x + outside.width / 2,
    y = outside.y + outside.height / 2;
  assert.ok(await shade.evaluate((el, [x, y]) => el === document.elementFromPoint(x, y), [x, y]));
  await page.mouse.click(x, y);
  await page.mouse.click(x, y, { button: 'right' });
  for (const key of [
    'Tab',
    'ArrowUp',
    'PageDown',
    'Escape',
    process.platform === 'darwin' ? 'Meta+n' : 'Control+n',
  ])
    await page.keyboard.press(key);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await guide.isVisible(), true);
  await button(guide, '跳过教程').click();
  await guide.waitFor({ state: 'hidden' });
  console.log('PASS 首次启动自动引导、遮罩拦截、键盘限制与跳过');
}

async function checkWalkthrough(app, page) {
  const practice = join(work, '练习论文');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, practice);
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  const openSettings = () => button(page.getByRole('navigation', { name: '论文工具' }), '设置').click();
  const guide = page.getByRole('region', { name: '跟练引导' });
  const step = (name) => guide.getByRole('heading', { name, exact: true }).waitFor();
  await openSettings();
  await button(settings, '关于').click();
  await settings.getByText('Copyright © 2026 Xinlei Zhou').waitFor();
  const { version } = JSON.parse(await readFile(new URL('../desktop/package.json', import.meta.url), 'utf8'));
  await settings.getByText(version, { exact: true }).waitFor();
  if (executablePath) assert.equal(await app.evaluate(({ app }) => app.getVersion()), version);
  assert.equal(await settings.getByRole('progressbar').count(), 0);
  assert.equal(await button(settings, '新手教程').count(), 0);
  await button(settings, '重新运行新手教程').click();
  await step('我们已为你准备好写作环境');
  await openSettings();
  await step('检查论文字体');
  await button(settings, '论文字体').click();
  await guide.getByRole('button', { name: /新建练习论文|先练习|现有字体练习/ }).click();
  await step('给练习论文起名');
  const projectForm = page.getByRole('dialog', { name: '新建练习论文' });
  const title = projectForm.getByLabel('论文题目');
  await title.focus();
  await title.dispatchEvent('compositionstart');
  await title.fill('练');
  await delay(1150);
  assert.equal(await title.getAttribute('data-coach'), 'true');
  await title.dispatchEvent('compositionend');
  await title.fill('一次自由练习');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.ok(await projectForm.isVisible());
  await step('单独存放这篇练习稿');
  await button(projectForm, '选择保存位置').click();
  await step('在引言里写一句话');
  await guide.locator('.zt-guide-ring').waitFor();
  const lines = page.locator('.monaco-editor .view-lines');
  await lines.click({ position: { x: 10, y: 10 } });
  await page.keyboard.insertText('资料见 @abc。');
  await guide.getByText(/找不到 @abc/).waitFor();
  await delay(750);
  await step('在引言里写一句话');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  await page.keyboard.insertText('这是我写的第一句话。');
  await step('保存刚写的内容');
  await button(page, '保存').click();
  await step('找到论文属性');
  await button(page, '属性').click();
  await step('在封面署名');
  const author = page.locator('[data-guide="author"][data-coach]');
  await author.click();
  const scroller = page.locator('.zt-properties');
  const before = await scroller.evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, 600);
  for (const key of ['ArrowDown', 'PageDown', 'Escape']) await page.keyboard.press(key);
  await delay(150);
  assert.equal(await scroller.evaluate((el) => el.scrollTop), before);
  assert.ok(await author.isVisible());
  await button(guide, '关闭教程').click();
  await guide.waitFor({ state: 'hidden' });
  await button(page, '图片').click();
  await lines.click({ position: { x: 10, y: 10 } });
  const end = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
  await page.keyboard.press(end);
  await page.keyboard.insertText('\n\n{@入口示意图}');
  await page.locator('[data-guide="caption-图片"]').click();
  await page.locator('[data-guide="caption-input-图片"]').fill('真实操作');
  await page.locator('[data-guide="caption-save-图片"]').click();
  await button(page, '文献').click();
  await button(page, '粘贴').click();
  await page.getByLabel('BibTeX 文献', { exact: true }).fill('@misc{gateA,title={Sample},year={2025}}');
  await button(page.getByRole('dialog'), '导入').click();
  await lines.click({ position: { x: 10, y: 10 } });
  await page.keyboard.press(end);
  await page.keyboard.insertText('\n\n## 样本\n\n**重点** 参见 @gateA。');
  const token = lines.locator('.zt-citation-token').filter({ hasText: '@gateA' });
  const color = (el) => el.evaluate((node) => getComputedStyle(node).color);
  const dark = (await page.locator('.zt-workspace').getAttribute('data-dark')) === 'true';
  assert.equal(await color(token), dark ? 'rgb(245, 156, 204)' : 'rgb(174, 41, 108)');
  assert.equal(
    await color(lines.locator('span').filter({ hasText: '**重点**' }).last()),
    await color(lines.locator('span').filter({ hasText: '##' }).last()),
  );
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  assert.match(await readFile(join(practice, 'article/introduction.typ'), 'utf8'), /真实操作/);
  assert.doesNotMatch(await readFile(intro, 'utf8'), /真实操作/);
  console.log('PASS 关于页重新跟练、输入与滚动保护、关闭后恢复编辑、图片题注设置、独立练习稿与引用配色');
}

let app, page;
try {
  await mkdir(profile);
  const env = { ...process.env };
  // Even in development, exercise the same settings UI used in a packaged app.
  delete env.ZUFE_FONT_PATH;
  app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : [resolve('desktop')]), '--user-data-dir=' + profile],
    env,
    timeout: 60_000,
  });
  const paths = await app.evaluate(
    ({ app, dialog }, { fontDir, project, output }) => {
      dialog.showOpenDialog = async (...args) => {
        const title = args.at(-1).title;
        const folder = title.includes('字体') ? fontDir : title === '打开论文文件夹' ? project : undefined;
        return { canceled: !folder, filePaths: folder ? [folder] : [] };
      };
      dialog.showSaveDialog = async (...args) => {
        const title = args.at(-1).title;
        const filePath = title === '新建论文文件夹' ? project : title === '导出 PDF' ? output : undefined;
        return { canceled: !filePath, filePath };
      };
      return [app.getPath('userData'), process.env.ZUFE_DATA];
    },
    { fontDir, project, output },
  );
  for (const path of paths) assert.equal(await realpath(path), await realpath(profile));

  page = await app.firstWindow({ timeout: 60_000 });
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /TypeError|ReferenceError/.test(message.text()))
      errors.push(message.text().slice(0, 300));
  });
  await checkFirstLaunch(page);
  const available = await checkFonts(page);
  await edit(page);
  for (const label of ['新建论文', '打开论文']) await button(page, label).locator('svg').waitFor();
  await checkPdf(page, available);
  await checkChapters(page);
  await checkHistoryAndResources(page);
  await button(page, '关闭 2 调查分析').click();
  await button(page, '关闭 1 引言').click();
  await button(page, '打开章节').waitFor();
  await button(page, '属性').click();
  const keyword = page.getByLabel('中文关键词', { exact: true });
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
  await button(page, '大纲').click();
  const firstChapter = page.getByRole('treeitem', { name: '1 引言', exact: true });
  await firstChapter.locator(':scope > .zt-outline-row').click({ button: 'right' });
  await button(page.getByRole('dialog'), '重命名').click();
  await page.getByPlaceholder('无需填写编号').fill('研究缘起');
  await button(page.getByRole('dialog'), '确定').click();
  const manuscript = page.locator('.monaco-editor .view-lines');
  await manuscript.filter({ hasText: '@研究缘起' }).waitFor();
  await manuscript.click({ position: { x: 12, y: 10 } });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.insertText('\n\n$$a^2+b^2$$');
  await page.keyboard.press(modifier + '+s');
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const result = await readFile(intro, 'utf8');
  assert.match(result, /研究缘起 <sec-introduction>/);
  assert.match(result, /@sec-introduction/);
  const blocks = JSON.parse(await readFile(join(project, 'assets', 'zufe-blocks.json'), 'utf8')).blocks;
  assert.ok(blocks.some((b) => b.source === 'a^2+b^2'));
  console.log('PASS 章节改名保留引用，快速保存也会收录独立公式');
  await checkWalkthrough(app, page);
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
        .catch(() => '未加载工作区'),
    );
  }
  throw error;
} finally {
  // Bypass the unsaved-changes dialog if an assertion interrupted the test.
  if (app) {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
  await rm(work, { recursive: true, force: true, maxRetries: 5 });
}
