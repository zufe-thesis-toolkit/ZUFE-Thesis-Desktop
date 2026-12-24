import {
  blank,
  readPaper,
  setBlockCaption,
  setFigureCaption,
  setTableCaption,
  targets,
  upsertBlock,
  upsertTable,
  writePaper,
} from './document';
import { manuscriptNames } from './names';
import { courseExample, entrance, practiceImage, practiceTitle } from './practice';
import { sandboxPrefix, type Asset, type Chapter, type Project, type Target } from './protocol';

const info = {
  title: practiceTitle,
  'title-en': 'Three Days at the Library',
  author: '周同学',
  department: '管理学院',
  major: '信息管理与信息系统',
  class: '信息管理一班',
  'student-id': '20250001',
  supervisor: '林老师',
  date: '2025-05-16',
  'review-form': 'none',
  'keywords-cn': ['图书馆', '入馆人数', '日均人数'],
  'keywords-en': ['library', 'visitors', 'daily average'],
};

function example(assets: Asset[]) {
  const { image, table, equation, code, bib } = courseExample;
  let paper = readPaper(blank(info), assets);
  paper.bib = bib;
  paper = upsertTable(paper, {
    key: 'tbl-counts',
    name: table.name,
    rows: table.rows,
    alignment: table.rows.map((_, i) => (i ? ['left', 'right'] : ['center', 'center'])),
  });
  paper = upsertBlock(paper, { key: 'eq-mean', kind: 'equation', ...equation });
  paper = upsertBlock(paper, {
    key: 'lst-mean',
    kind: 'code',
    name: code.name,
    language: code.language,
    source: code.source,
  });
  const chapter = (kind: Chapter['kind']) => paper.chapters.find((c) => c.kind === kind)!;
  chapter('abstract-cn').text =
    '图书馆每天接待多少位读者？本文使用三天的模拟记录，对比同一时段的入馆人数。周一至周三共有 450 人入馆，日均 150 人。仅凭这三天的记录，还无法判断一周中哪天的客流量最大。';
  chapter('abstract-en').text =
    'How many people visit the library each day? In this example, we count visitors over the same time interval on three days. The simulated counts total 450 visits, or 150 per day. Three days of observations cannot establish a weekly pattern.';
  const methods = chapter('body');
  const results: Chapter = {
    kind: 'body',
    id: 'article/results.typ',
    path: 'article/results.typ',
    title: '观察结果',
    text: '',
  };
  paper.chapters.splice(paper.chapters.indexOf(methods) + 1, 0, results);
  const appendix: Chapter = {
    kind: 'appendix',
    id: 'article/appendix-record.typ',
    path: 'article/appendix-record.typ',
    title: '记录说明',
    text: '1. 每天在同一位置记录入馆人数。\n2. 将一天的记录合并为一行，核对日期和总数。\n3. 按日汇总后计算平均值。',
  };
  paper.chapters.splice(paper.chapters.indexOf(chapter('acknowledgements')), 0, appendix);
  const encode = manuscriptNames(paper).encodeManuscript;
  methods.text = encode(
    [
      '## 观察地点',
      '我们在图书馆入口记录了三天的客流量。蓝色箭头标出读者进入大厅的方向，位置见 @入口示意图。',
      '{@入口示意图}',
      '## 计数方法',
      '### 观察时段',
      '从周一到周三，**每天上午九点至十点**记录一次。统计单位为*人次*。^[同一名读者再次进入时，另计一次。]',
      '### 记录范围',
      '本文使用模拟资料 [@gateA]。记录表和计数说明采用相同的口径 [@gateA; @gateB]。',
    ].join('\n\n'),
  );
  results.text = encode(
    [
      '## 每日记录',
      '按照 @引言 说明的方法，整理各日的入馆人数，结果见 @每日人数。',
      '{@每日人数}',
      '## 计算日均人数',
      '观察天数为 $n=3$，将三天的人数相加，再除以天数，计算过程见 @日均人数。',
      '{@日均人数}',
      '我们用 Python 复核了结果。变量 `counts` 存放三天的人数，程序见 @均值计算。',
      '{@均值计算}',
    ].join('\n\n'),
  );
  chapter('conclusion').text =
    '在相同的一小时内，周三比周一多了 60 人次。要判断这一差异是否与星期有关，还需连续观察更多周次。';
  chapter('acknowledgements').text = '感谢参与计数练习并核对记录的同学。本文的记录和文献均为演示而设。';
  const placement = (kind: Target['kind']) => targets(paper).find((t) => t.kind === kind)!;
  paper = setFigureCaption(paper, placement('figure'), image.caption, 75);
  paper = setTableCaption(paper, placement('table'), table.caption);
  paper = setBlockCaption(paper, placement('code'), code.caption);
  const { files, issues } = writePaper(paper, true);
  const error = issues.find((i) => i.severity === 'error');
  if (error) throw new Error(error.message);
  return files;
}

// Build a fresh native paper for each visit. A guided exercise starts on a
// clear page so example content can never complete a student's steps for them.
export function sandboxProject(guided = false): Project {
  const assets: Asset[] = guided
    ? []
    : [
        {
          name: practiceImage,
          path: 'assets/' + practiceImage + '.svg',
          reference: 'entrance',
          data: btoa(String.fromCharCode(...new TextEncoder().encode(entrance))),
        },
      ];
  const files = guided ? blank({ title: practiceTitle, date: info.date, 'review-form': 'none' }) : example(assets);
  return { root: sandboxPrefix + crypto.randomUUID(), revision: 'built-in', files, assets };
}
