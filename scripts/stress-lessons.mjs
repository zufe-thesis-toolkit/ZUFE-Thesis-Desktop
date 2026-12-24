import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { checkLesson } from './manual-smoke.mjs';

const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const expected = {
  给内容分小节: '观察方法',
  再分一级: '记录时段',
  标出重点: '上午',
  让文字倾斜: 'visits',
  标记行内代码: 'counts',
  列出操作步骤: '计算平均数',
  写上下标: '面积单位',
  补一条脚注: '观察期',
  在句子里写公式: '共记录',
  在句中引用章节: '研究范围',
  把新章加入正文: '观察结果',
  在封面署名: '小周',
  添加中文关键词: '图书馆',
  添加英文关键词: 'library',
  把表格放进正文: '120',
  确认表注: '三个观测日的入馆人数',
  把图片放进正文: '入口示意图',
  确认图注: '图书馆入口位置',
  应用图片宽度: '图书馆入口位置',
  把公式放进正文: '150',
  让手写公式自动收起: '450',
  把代码放进正文: 'counts',
  确认题注: '计算三天的平均入馆人数',
  用代码围栏插入程序: 'Hello',
  引用第一条文献: '记录方法',
  同时引用两条文献: '两项资料',
};
const button = (scope, name) => scope.getByRole('button', { name, exact: true });

// This checks the visible text runs under the actual highlight, not just
// whether a page somewhere in the document contains a familiar string.
async function output(page, step, expectedText) {
  const mark = page.locator('.zp-lesson-result');
  await page.locator('.zp-sheet:has(.zp-lesson-result) .zp-text [data-run]').first().waitFor();
  const proof = await mark.evaluate((el) => {
    const sheet = el.closest('.zp-sheet');
    const mark = el.getBoundingClientRect();
    const page = sheet.closest('.zp-pages').getBoundingClientRect();
    const lens = document.querySelector('.zp-lesson-detail:not([hidden])');
    const text = Array.from(sheet.querySelectorAll('.zp-text [data-run]:not([data-artifact])'))
      .filter((span) => {
        const r = span.getBoundingClientRect();
        const y = (r.top + r.bottom) / 2;
        return y >= mark.top && y <= mark.bottom;
      })
      .map((span) => span.textContent)
      .join('')
      .replace(/\s/g, '');
    const canvas = sheet.querySelector('.zp-canvas canvas');
    const box = canvas.getBoundingClientRect();
    const scale = canvas.height / box.height;
    const pixel = canvas
      .getContext('2d')
      .getImageData(
        0,
        Math.max(0, Math.round((mark.top - box.top) * scale)),
        canvas.width,
        Math.ceil(mark.height * scale),
      ).data;
    // The sample has blue outlines and a blue arrow. Compare its measured
    // width before and after the resize exercise independently of the caption.
    let first = canvas.width,
      last = -1;
    for (let i = 0; i < pixel.length; i += 4) {
      if (pixel[i + 2] - pixel[i] < 25 || pixel[i + 3] < 128) continue;
      const x = (i / 4) % canvas.width;
      first = Math.min(first, x);
      last = Math.max(last, x);
    }
    return {
      figureWidth: (last - first + 1) / canvas.width,
      text,
      ink: pixel.some((c, i) => i % 4 !== 3 && c < 150),
      visible:
        mark.top >= page.top - 2 &&
        mark.bottom <= page.bottom + 2 &&
        (!lens || mark.bottom <= lens.getBoundingClientRect().top + 2),
    };
  });
  assert.ok(proof.visible && proof.ink, step + ' ' + JSON.stringify(proof));
  const needle = expectedText[step] ?? expected[step] ?? (step.startsWith('在句子里引用') ? '相关内容见' : '');
  assert.ok(needle && proof.text.includes(needle), step + ' ' + JSON.stringify({ needle, ...proof }));
  if (step.startsWith('在句子里引用')) assert.match(proof.text, /\d/);
  assert.doesNotMatch(proof.text, /\{@|@gate|## |@引言/);
  return proof;
}

// The recompiled PDF can be byte-identical to the one that failed to paint.
// Fail just the page-size canvases in this disposable window, restore the
// browser API and retry without changing the manuscript or leaving the step.
async function failedPaint(page, card) {
  await page.locator('.zp-sheet:has(.zp-lesson-result) .zp-canvas canvas').evaluate((canvas) => {
    const { width, height } = canvas;
    const original = HTMLCanvasElement.prototype.getContext;
    window.restorePagePaint = () => {
      HTMLCanvasElement.prototype.getContext = original;
      delete window.restorePagePaint;
    };
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === '2d' && this.width === width && this.height === height)
        throw new DOMException('模拟页面不可用', 'InvalidStateError');
      return original.call(this, type, ...args);
    };
  });
  try {
    await page.keyboard.insertText('重新排版');
    await button(card, '重试预览').waitFor({ timeout: 6000 });
    assert.equal(await page.locator('.zp-lesson-result').count(), 0);
    assert.equal(await button(card, '继续').count(), 0);
    assert.ok(await page.getByText('本页显示失败', { exact: true }).count());
  } finally {
    await page.evaluate(() => window.restorePagePaint());
  }
  await button(card, '重试预览').click();
  await page
    .locator('.zp-sheet:has(.zp-lesson-result) .zp-text')
    .filter({ hasText: '重新排版' })
    .waitFor({ timeout: 10000 });
  assert.equal(await card.getAttribute('data-step'), '给内容分小节');
  assert.ok(await button(card, '继续').isEnabled());
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.monaco-editor')));
}

async function interruptedTyping(page, card, record) {
  const next = button(card, '继续');
  const reset = button(card, '重写本步');
  const type = (text) => page.keyboard.insertText(text);
  const same = async () => {
    assert.equal(await card.getAttribute('data-step'), '给内容分小节');
    assert.equal(await next.isEnabled(), false);
  };
  await type('## ');
  // Issue real Chromium composition events, including a pause while the
  // candidate still contains multiple valid heading characters.
  const ime = await page.context().newCDPSession(page);
  try {
    for (const text of ['y', 'yan', '研究']) {
      await ime.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await delay(125);
      await same();
    }
    await ime.send('Input.insertText', { text: '研' });
  } finally {
    await ime.detach();
  }
  await delay(800);
  await same();
  await record?.('输入一个字');
  await type('究');
  await card.locator('button.zt-primary:enabled').waitFor({ timeout: 10000 });
  await page.keyboard.press('Backspace');
  await delay(200);
  await same();
  await type('究方法');
  await card.locator('button.zt-primary:enabled').waitFor();
  for (const text of ['甲', '乙', '丙', '丁']) await type(text);
  await page.locator('.zp-sheet:has(.zp-lesson-result) .zp-text').filter({ hasText: '甲乙丙丁' }).waitFor();
  await delay(850);
  assert.equal(await card.getAttribute('data-step'), '给内容分小节');
  await failedPaint(page, card);
  await type(' $x');
  await card.getByText(/行内公式需要/).waitFor();
  await same();
  await reset.click();
  await same();
  await page.keyboard.press('Backspace');
  await type('##');
  await delay(180);
  await same();
  await reset.click();
  await same();
}

export async function stressLessons(page, { pick, stats, record, round }) {
  let beforeResize;
  // Also test student-authored exercises so that matching the built-in
  // example cannot mask a stale document or a hard-coded resource name.
  const custom = round % 4 >= 2;
  const input = custom
    ? {
        给内容分小节: '## 本周观察',
        再分一级: '### 午后记录',
        写一条图注: '一楼入口示意',
        缩小图片: '61',
        给表格取名: '自编数据',
        写一条表注: '午后登记的人数',
        给公式取名: '每日均数',
        输入分数算式: '\\frac{21+23}{2}=22',
        给代码取名: '计算函数',
        写一条题注: '求平均值',
      }
    : {};
  const expectedText = custom
    ? {
        给内容分小节: '本周观察',
        再分一级: '午后记录',
        确认图注: input.写一条图注,
        应用图片宽度: input.写一条图注,
        把表格放进正文: '127',
        确认表注: input.写一条表注,
        把公式放进正文: '22',
        确认题注: input.写一条题注,
      }
    : {};

  for (const name of [
    '文字与语法',
    '图片',
    '表格',
    '公式',
    '代码',
    '论文属性',
    '文献',
    '章节与大纲',
    '编辑与预览',
  ]) {
    await checkLesson(page, name, {
      input,
      enterCells: custom
        ? async ({ highlighted, card }) => {
            await highlighted.click();
            for (const [index, value] of ['日期', '人数', '周五', '127'].entries()) {
              if (index) await page.keyboard.press('Tab');
              const at = await page.evaluate(() => document.activeElement?.getAttribute('data-at'));
              assert.equal(at, ['0-0', '0-1', '1-0', '1-1'][index]);
              await page.keyboard.insertText(value);
              if (index < 3) assert.equal(await button(card, '继续').isEnabled(), false);
            }
            stats.manualTables++;
          }
        : undefined,
      choose:
        round % 2 === 1
          ? async ({ guide }) => {
              const cite = guide.startsWith('cite-');
              if (cite) await page.keyboard.insertText('相关内容见 ');
              await page.keyboard.type('@');
              const label = (cite ? '引用' : '插入') + name + ' @';
              const item = page.getByRole('option', { name: new RegExp('^' + label) }).first();
              await item.waitFor();
              const first = (await item.getAttribute('aria-label')).slice(label.length)[0];
              await page.keyboard.insertText(first);
              await item.click({ timeout: 3500 });
              stats.picker++;
            }
          : undefined,
      async select({ step, highlighted, card }) {
        if (custom) {
          await highlighted.click();
          return;
        }
        const at = await highlighted.boundingBox();
        const end = await page.locator('.zt-table-form input[data-at="3-1"]').boundingBox();
        assert.ok(at && end);
        await page.mouse.move(at.x + 10, at.y + at.height / 2);
        await page.mouse.down();
        await delay(380);
        await page.mouse.move(end.x + 10, end.y + end.height / 2, { steps: 9 });
        await delay(310);
        await page.mouse.up();
        assert.equal(await card.getAttribute('data-step'), step);
        assert.equal(await page.locator('.zt-table-form td[aria-selected=true]').count(), 3);
        stats.ranges++;
      },
      async before({ step, card, highlighted, writing, guide }) {
        const point = await page.evaluate(() => {
          const points = [];
          for (let y = 60; y < innerHeight - 5; y += 87)
            for (let x = 8; x < innerWidth; x += 91) {
              if (document.elementFromPoint(x, y)?.matches('.zt-guide-shade')) points.push({ x, y });
            }
          return points;
        });
        assert.ok(point.length, step);
        for (let i = 0; i < 2; i++) {
          const { x, y } = pick(point);
          await page.mouse.click(x, y, { button: i ? 'right' : 'left' });
          stats.blockedClicks++;
        }
        await page.mouse.wheel(0, pick([-1, 1]) * 750);
        await page.keyboard.press('Escape');
        await page.keyboard.press(
          pick(['PageDown', 'Home', modifier + '+o', modifier + '+,', modifier + '+b', modifier + '+s']),
        );
        stats.blockedKeys += 2;
        assert.equal(await card.getAttribute('data-step'), step);
        await highlighted.waitFor();
        if (step === '给内容分小节') {
          await interruptedTyping(page, card, round === 0 ? record : undefined);
          stats.previewRetries++;
        }
        if (guide.startsWith('place-') || guide.startsWith('cite-')) {
          await page.keyboard.insertText('误输入 $x');
          await card.getByText(/行内公式需要/).waitFor();
          assert.equal(await button(card, '继续').isEnabled(), false);
          await button(card, '重写本步').click();
          await card.getByText(/行内公式需要/).waitFor({ state: 'hidden' });
          assert.doesNotMatch(await page.locator('.view-lines').textContent(), /误输入/);
          stats.resets++;
        }
        if (writing && step === '再分一级') {
          for (const key of ['ArrowUp', 'Backspace', modifier + '+a', 'Backspace']) await page.keyboard.press(key);
          await page.keyboard.insertText('### 片');
          await delay(310);
          assert.equal(await button(card, '继续').isEnabled(), false);
          await button(card, '重写本步').click();
          assert.match(await highlighted.locator('.view-lines').innerText(), custom ? /本周观察/ : /观察方法/);
        }
        if (step === '写一条图注' || step === '给表格取名') {
          await highlighted.fill('测');
          await delay(690);
          await page.keyboard.press('Enter');
          assert.equal(await card.getAttribute('data-step'), step);
          assert.equal(await highlighted.inputValue(), '测');
        }
        stats.guided++;
      },
      async review({ step, card }) {
        assert.equal(await card.getAttribute('data-step'), step);
        if (await card.getAttribute('data-output')) {
          if (step.startsWith('在句子里引用')) {
            await delay(310);
            await page.keyboard.insertText('，便于核对。');
            await page
              .locator('.zp-sheet:has(.zp-lesson-result) .zp-text')
              .filter({ hasText: '便于核对' })
              .waitFor();
            await card.locator('button.zt-primary:enabled').waitFor();
            stats.sentences++;
          }
          await delay(100);
          const proof = await output(page, step, expectedText);
          if (step.startsWith('在句子里引用')) assert.ok(proof.text.includes('便于核对'), proof.text);
          if (step === '确认图注') {
            beforeResize = proof.figureWidth;
            assert.ok(beforeResize > 0.4, JSON.stringify(proof));
          }
          if (step === '应用图片宽度') {
            const ratio = proof.figureWidth / beforeResize;
            assert.ok(
              Math.abs(ratio - (custom ? 0.61 : 0.75)) < 0.025,
              JSON.stringify({ beforeResize, ratio, proof }),
            );
            stats.widths++;
          }
          const box = await page.locator('.zp-lesson-result').boundingBox();
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          assert.equal(await card.getAttribute('data-step'), step);
          if (
            ['给内容分小节', '确认表注', '应用图片宽度', '把新章加入正文', '在句子里引用图片编号'].includes(step)
          ) {
            await delay(700);
            assert.equal(await card.getAttribute('data-step'), step);
          }
          if (round === 0) await record(step);
          stats.pdf++;
        }
        stats.confirmations++;
      },
    });
    stats.lessons++;
    assert.equal(await page.locator('[data-coach],.zt-guide,.zp-lesson-result,.zp-lesson-detail').count(), 0);
  }
}
