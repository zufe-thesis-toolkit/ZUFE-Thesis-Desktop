import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Chapter, Paper } from '../studio/src/common/protocol';
import { followOffset, manuscriptJump, manuscriptLocation } from '../studio/src/browser/sync';

const paragraph = '同一段落在上一页开始，接着核对各组样本记录，剔除重复数据并复查结果。';
const chapter: Chapter = {
  id: 'two',
  path: 'article/two.typ',
  kind: 'body',
  title: '研究方法',
  text: ['## 资料来源', '## 样本分析', '### 数据清洗 {#sec-clean}', paragraph].join('\n'),
};
const paper: Paper = {
  info: {},
  chapters: [{ ...chapter, id: 'one', path: 'article/one.typ' }, chapter],
  bib: '',
};
const active = () => true;

function preview(continuationPage = 6) {
  const bookmark = (title: string, page: number) => ({
    title,
    dest: [page - 1, { name: 'FitH' }, 875],
    items: [],
  });
  const read: number[] = [];
  const pdf = {
    numPages: 9,
    getOutline: async () => [
      bookmark('封面', 1),
      bookmark('第1章 研究方法', 3),
      {
        ...bookmark('第2章 研究方法', 4),
        items: [
          {
            ...bookmark('2.2 样本分析', 4),
            items: [{ title: '2.2.1 数据清洗', dest: 'clean', items: [] }, bookmark('2.2.2 结果', 8)],
          },
        ],
      },
    ],
    getDestination: async (name: string) => (name === 'clean' ? [{ num: 42 }, { name: 'XYZ' }, 0, 750] : null),
    getPageIndex: async (ref: { num: number }) => {
      assert.equal(ref.num, 42);
      return 4;
    },
    getPage: async (num: number) => ({
      view: [0, 0, 600, 1000],
      getTextContent: async () => {
        read.push(num);
        const lines =
          num === 5
            ? ['同一段落在上一页开始，']
            : num === continuationPage
              ? ['接着核对各组样本记录，', '剔除重复数据 并复查结果。']
              : [];
        return { items: lines.map((str) => ({ str, transform: [1, 0, 0, 1, 0, 500] })) };
      },
    }),
  } as unknown as PDFDocumentProxy;
  return { pdf, read };
}

test('a nested bookmark resolves 2.2.1 through its named destination without scanning text', async () => {
  const { pdf, read } = preview();
  const jump = manuscriptJump(paper, chapter, 3);
  assert.deepEqual(
    jump.trail?.map((h) => h.label),
    ['2 研究方法', '2.2 样本分析', '2.2.1 数据清洗'],
  );
  assert.deepEqual(await manuscriptLocation(pdf, jump, active), { num: 5, ratio: 0.25 });
  assert.deepEqual(read, []);
});

test('chapter numbers distinguish identical Chinese titles in 第1章 and 第2章', async () => {
  const { pdf } = preview();
  for (const [index, item] of paper.chapters.entries()) {
    const jump = manuscriptJump(paper, { ...item, text: '' }, 1);
    assert.deepEqual(await manuscriptLocation(pdf, jump, active), { num: index + 3, ratio: 0.125 });
  }
});

test('a fresh edit after a manual return to the cover can locate the same paragraph again', async () => {
  const { pdf, read } = preview();
  const edit = () => manuscriptJump(paper, chapter, 4, true, paragraph.length + 1);
  const first = edit();
  const target = { num: 6, ratio: 0.5 };
  assert.deepEqual(await manuscriptLocation(pdf, first, active), target);
  const cover = { title: '封面', trail: [{ title: '封面', label: '封面' }] };
  assert.equal((await manuscriptLocation(pdf, cover, active))?.num, 1);
  const again = edit();
  assert.notEqual(again, first);
  assert.deepEqual(await manuscriptLocation(pdf, again, () => again !== first), target);
  assert.deepEqual(read, [5, 6]);
});

test('paragraph text spanning pages follows reflow in the newly compiled PDF and stops at the next section', async () => {
  const jump = manuscriptJump(paper, chapter, 4, true, paragraph.length + 1);
  assert.deepEqual(await manuscriptLocation(preview(7).pdf, jump, active), { num: 7, ratio: 0.5 });
  const moved = preview(8);
  assert.deepEqual(await manuscriptLocation(moved.pdf, jump, active), { num: 5, ratio: 0.25, fallback: true });
  assert.ok(!moved.read.includes(9));
});

test('an identical sentence above the section on the same page is ignored', async () => {
  const { pdf } = preview();
  const anchor = '核对各组样本记录';
  pdf.getPage = (async () => ({
    view: [0, 0, 600, 1000],
    getTextContent: async () => ({
      items: [900, 200].map((y) => ({ str: anchor, transform: [1, 0, 0, 1, 0, y] })),
    }),
  })) as unknown as PDFDocumentProxy['getPage'];
  const jump = manuscriptJump(paper, chapter, 3);
  assert.deepEqual(await manuscriptLocation(pdf, { ...jump, anchors: [anchor] }, active), { num: 5, ratio: 0.8 });
});

test('typing never recenters a visible line, while deliberate outline navigation still aligns it', () => {
  const sheet = { offsetTop: 2085, offsetHeight: 675 };
  const point = { num: 4, ratio: 0.52 };
  assert.equal(followOffset({ scrollTop: 2131, clientHeight: 610 }, sheet, point, true), undefined);
  assert.equal(followOffset({ scrollTop: 2131, clientHeight: 610 }, sheet, point, false), 2161.5);
  assert.equal(followOffset({ scrollTop: 0, clientHeight: 610 }, sheet, point, true), 2161.5);
  assert.equal(followOffset({ scrollTop: 3100, clientHeight: 610 }, sheet, point, true), 2161.5);
});

test('a nearby edit checks the last page first, and a blank line does not jump back to the chapter', async () => {
  const { pdf, read } = preview();
  const jump = manuscriptJump(paper, chapter, 4, true, paragraph.length + 1);
  const previous = { num: 6, ratio: 0.5 };
  assert.deepEqual(await manuscriptLocation(pdf, jump, active, previous), previous);
  assert.deepEqual(read, [6]);
  const empty = { ...jump, anchors: [] };
  assert.deepEqual(await manuscriptLocation(pdf, empty, active, previous), { ...previous, fallback: true });
  assert.deepEqual(await manuscriptLocation(pdf, empty, active, { num: 9, ratio: 0.8 }), {
    num: 5,
    ratio: 0.25,
    fallback: true,
  });
  assert.equal(await manuscriptLocation(pdf, jump, () => false, previous), undefined);
  assert.deepEqual(await manuscriptLocation(preview(7).pdf, jump, active, previous), { num: 7, ratio: 0.5 });
});
