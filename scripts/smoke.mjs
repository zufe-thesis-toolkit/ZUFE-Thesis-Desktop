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
  await page.keyboard.type('sec-introq');
  await chooser.locator('.zt-refs-empty').waitFor();
  await page.keyboard.press('Backspace');
  await chooser.locator('[data-key="sec-introduction"]').waitFor();
  await page.keyboard.press('Space');
  await chooser.waitFor({ state: 'hidden' });
  for (let i = 0; i < '@sec-intro '.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('@sec-intro', { delay: 35 });
  await chooser.locator('[data-key="sec-introduction"]').waitFor();
  await page.keyboard.press('Enter');
  await chooser.waitFor({ state: 'hidden' });
  await lines(1)
    .filter({ hasText: /相关内容见\s@sec-/ })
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
  await button(page, '资源').click();
  await button(page, '代码').click();
  await button(page, '插入代码块').click();
  await page.getByPlaceholder('例如 数据清洗步骤').fill('课堂示例');
  await page.getByPlaceholder('在这里粘贴或输入代码').fill('print("$literal$")');
  await button(page, '插入').click();
  const item = page.locator('.zt-resource-link').filter({ hasText: '课堂示例' }).last();
  await item.waitFor();
  assert.match(await item.innerText(), /Python.*@lst-/s);
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  await pending.waitFor();
  await history.click();
  await page.locator('.zt-pending').filter({ hasText: '当前改动未被版本化管理' }).waitFor();
  const header = page.locator('.zt-file-summary').first();
  const diff = page.locator('.zt-file-diff').first();
  await diff.locator('[data-kind=add]').filter({ hasText: '$literal$' }).first().waitFor();
  await header.click();
  await diff.waitFor({ state: 'hidden' });
  await header.click();
  await diff.waitFor();
  await page.keyboard.press('Escape');
  await button(page, '打开论文').click();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await button(page, '资源').click();
  await button(page, '代码').click();
  await item.click();
  await source.filter({ hasText: '完整脚注内容。' }).waitFor();
  await source.filter({ hasText: '$Typst$、$TeX$' }).waitFor();
  await button(page, '公式').click();
  assert.equal(await page.locator('[data-section=library]').count(), 0);
  assert.equal(await page.locator('.zt-equation-preview .katex').count(), 0);
  await source.click();
  await page.keyboard.press(end);
  await page.keyboard.insertText('\n\n$$x_1^2$$ {#eq-old}\n\n见 @eq-old。');
  await page.locator('.zt-equation-preview .katex').waitFor();
  await button(page, '公式设置 @eq-old').click();
  const dialog = page.getByRole('dialog', { name: '公式设置' });
  await dialog.getByLabel('引用名', { exact: true }).fill('result');
  await button(dialog, '确定').click();
  await source.getByText('@eq-result', { exact: true }).last().hover();
  await page.locator('.zt-reference-popup[data-key="eq-result"] .katex').waitFor();
  await page.mouse.move(15, 150);
  await button(page, '保存').click();
  await status.getByText('已保存', { exact: true }).waitFor();
  console.log('PASS 历史提示、逐文件对比、公式预览与编辑、代码围栏保存与重开');
}

async function checkPictures(page) {
  await button(page, '资源').click();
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
  await lines.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('@');
  await page.getByRole('option', { name: '插入图片 workflow @fig-workflow' }).click();
  await page.locator('[data-section=manuscript] .zt-resource-link').first().waitFor();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('见 @fig-workflow。');
  await picture.click({ button: 'right' });
  const dialog = page.getByRole('dialog', { name: '图片设置' });
  await dialog.getByLabel('图片名称').fill('研究流程');
  const suffix = dialog.getByLabel('引用名', { exact: true });
  assert.equal(await suffix.inputValue(), 'workflow');
  await suffix.fill('流程1');
  assert.equal(await button(dialog, '确定').isDisabled(), true);
  await suffix.fill('process');
  await button(dialog, '确定').click();
  await button(page, '预览图片 研究流程').waitFor();
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const article = join(project, 'article');
  const bodies = await Promise.all((await readdir(article)).map((name) => readFile(join(article, name), 'utf8')));
  const edited = bodies.find((s) => s.includes('assets/研究流程.svg'));
  assert.ok(edited);
  assert.equal(edited.split('fig-process').length - 1, 2);
  assert.doesNotMatch(edited, /fig-workflow/);
  assert.ok((await readdir(join(project, 'assets'))).includes('研究流程.svg'));
  console.log('PASS 导入、预览、插图、独立设置文件名和英文引用名、批量更新交叉引用');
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
  await modal.getByLabel('引用名', { exact: true }).fill('survey');
  const cell = modal.getByLabel('B2', { exact: true });
  assert.equal(await cell.inputValue(), '57');
  await cell.fill('59');
  await button(modal, '加列').click();
  await modal.getByLabel('C2', { exact: true }).waitFor();
  await button(modal, '撤销').click();
  await button(modal, '添加到表格库').click();
  const preview = button(page, '预览表格 调查结果');
  await preview.locator('.zt-unused').waitFor();
  await preview.click();
  await modal.getByRole('cell', { name: '59' }).waitFor();
  await button(modal, '关闭').last().click();
  const lines = page.locator('.monaco-editor .view-lines');
  assert.doesNotMatch(await lines.innerText(), /@tbl-survey/);
  await lines.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('@tbl-sur');
  await page.getByRole('option', { name: /插入表格.*@tbl-survey/ }).click();
  await page.keyboard.insertText('\n\n见 @tbl-survey。');
  const entry = page.locator('[data-section=manuscript] .zt-resource-link').first();
  await entry.waitFor();
  assert.match(await entry.innerText(), /2 调查分析/);
  await button(page, '编辑表注 调查结果').click();
  await modal.getByLabel('表注', { exact: true }).fill('各组人数');
  await button(modal, '确定').click();
  await button(page, '表格设置 调查结果').click();
  await modal.getByLabel('引用名', { exact: true }).fill('group');
  await button(modal, '确定').click();
  await lines.getByText('@tbl-group', { exact: true }).last().hover();
  await page.locator('.zt-reference-popup[data-key="tbl-group"] table').getByText('59').waitFor();
  await page.mouse.move(15, 150);
  await button(page, '保存').click();
  await page.locator('.zt-status').getByText('已保存', { exact: true }).waitFor();
  const data = JSON.parse(await readFile(join(project, 'assets', 'zufe-tables.json'), 'utf8'));
  assert.equal(data.tables[0].key, 'tbl-group');
  const article = join(project, 'article');
  const bodies = await Promise.all((await readdir(article)).map((name) => readFile(join(article, name), 'utf8')));
  const edited = bodies.find((s) => s.includes('<tbl-group>'));
  assert.ok(edited?.includes('各组人数') && edited.includes('59') && edited.includes('@tbl-group'));
  assert.doesNotMatch(edited, /tbl-survey/);
  await button(page, '打开论文').click();
  await page.getByRole('tab', { name: '1 引言', selected: true, exact: true }).waitFor();
  await button(page, '资源').click();
  await button(page, '表格').click();
  await button(page, '编辑表注 各组人数').waitFor();
  await preview.click();
  await modal.getByRole('cell', { name: '59' }).waitFor();
  await button(modal, '关闭').last().click();
  // Dispatch the clipboard payload directly, without touching the system clipboard.
  await lines.click();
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
  await modal.getByLabel('引用名', { exact: true }).fill('counts');
  await button(modal, '下一页数据').click();
  assert.equal(await modal.getByLabel('B102', { exact: true }).inputValue(), '100');
  await button(modal, '插入表格').click();
  await lines.getByText('@tbl-counts', { exact: true }).first().waitFor();
  await button(page, '预览表格 分组统计').waitFor();
  console.log('PASS 表格导入、网格编辑与撤销、插入与引用、单独改表注、改键、悬浮预览、重开及粘贴大表');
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
  console.log('PASS 渲染预览、导出 PDF');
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
  const available = await checkFonts(page);
  await edit(page);
  await checkPdf(page, available);
  await checkChapters(page);
  await checkHistoryAndResources(page);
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
  console.log('PASS 关键词校验、撤销重做与属性自动保存');
  await checkPictures(page);
  await checkTables(page);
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
