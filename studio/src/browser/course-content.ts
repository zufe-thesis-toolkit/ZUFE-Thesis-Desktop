import { keywordProblem } from '../common/keywords';
import { practiceImage, practiceTitle } from '../common/practice';
import { resourceTour } from './resource-tour';
import type { CourseStep, Lesson } from './tour-types';

export const courseExample = {
  image: { name: practiceImage, caption: '图书馆入口位置' },
  table: {
    name: '每日人数',
    caption: '三个观测日的入馆人数',
    rows: [
      ['日期', '人数'],
      ['周一', '120'],
      ['周二', '150'],
      ['周三', '180'],
    ],
  },
  equation: { name: '日均人数', source: '\\frac{120+150+180}{3}=150' },
  code: {
    name: '均值计算',
    source: 'counts = [120, 150, 180]\nprint(sum(counts) / len(counts))',
    caption: '计算三天的平均入馆人数',
    language: 'python',
  },
  bib: [
    '@misc{gateA,',
    '  author = {{观察练习组}},',
    '  title = {入馆人数记录表（模拟资料）},',
    '  year = {2025}',
    '}',
    '',
    '@misc{gateB,',
    '  author = {{观察练习组}},',
    '  title = {入馆计数说明（模拟资料）},',
    '  year = {2025}',
    '}',
  ].join('\n'),
};

const value = (el: HTMLElement | null) => (el as HTMLInputElement | null)?.value.trim() ?? '';
const modal = (kind: string) => 'dialog[data-title="' + kind + '"]';
const added = '新建章节';
const bibliography = '粘贴练习文献';
const history = '打开历史版本';
const goBack = '搜索写过的章节';
const write = (title: string, body: string, example: string, pattern: RegExp): CourseStep => ({
  title,
  body,
  target: 'editor',
  example,
  done: ({ text }) => pattern.test(text),
});
const panel = (name: string, title: string, body: string, key = name): CourseStep => ({
  title,
  body,
  target: '.zt-rail [aria-label="' + name + '"]',
  done: (ctx) => ctx.panel === key,
});
export const setup: CourseStep[] = [
  {
    title: '给练习论文起名',
    target: 'dialog[data-title="新建练习论文"] input[data-focus]',
    body: '输入练习稿的题目，也可以复制下方的示例。练习内容不会写入现有论文。',
    example: practiceTitle,
    done: (_, el) => !!value(el),
  },
  {
    title: '单独存放这篇练习稿',
    target: 'dialog[data-title="新建练习论文"] button[type=submit]',
    body: '保留“启用本地版本记录”选项。单击“选择保存位置”，然后指定一个新文件夹。',
  },
];
export const course: Lesson[] = [
  {
    id: 'start',
    title: '第一段正文',
    steps: [
      write(
        '在引言里写一句话',
        '在“引言”末尾输入一句话，说明观察对象。句末加上句号，右侧的 PDF 预览会自动更新。',
        '我们记录了三天的入馆人数。',
        /[^\s。！？.?!][。！？.?!]/,
      ),
      {
        title: '保存刚写的内容',
        target: '[data-guide="save"]',
        body: '选择“保存”，将更改写入论文文件夹。底部状态栏会从“未保存”变为“已保存”。',
        done: ({ dirty, text }) => !!text && !dirty,
      },
    ],
  },
  {
    id: 'properties',
    title: '封面与关键词',
    steps: [
      panel(
        '属性',
        '找到论文属性',
        '在左侧选择“属性”。你可以在此填写封面信息、选择论文类型，以及设置匿名稿和评阅表。',
        'properties',
      ),
      {
        title: '在封面署名',
        panel: '属性',
        target: '[data-guide="author"]',
        body: '在“姓名”中输入练习用的名字。更改会自动保存，右侧预览会显示姓名所在的页面。',
        example: '小周',
        done: ({ paper }) => !!String(paper.info.author ?? '').trim(),
      },
      ...(['中文', '英文'] as const).map((lang, i): CourseStep => ({
        title: '添加' + lang + '关键词',
        panel: '属性',
        target: '.zt-properties input[aria-label="' + lang + '关键词"]',
        body:
          '在“' +
          lang +
          '关键词”中输入一个词，然后按 Enter 键生成标签。' +
          (i
            ? '红色标签表示语言不符。选择标签上的“×”可删除该词。'
            : '右侧预览会显示摘要页。重复此操作可添加更多关键词。'),
        example: i ? 'library' : '图书馆',
        done: ({ paper }, el) => {
          if ((el as HTMLInputElement | null)?.value) return false;
          const field = i ? 'keywords-en' : 'keywords-cn';
          const list = paper.info[field];
          return (
            Array.isArray(list) &&
            list.length > 0 &&
            list.every((word) => word.trim() && !keywordProblem(field, word))
          );
        },
      })),
    ],
  },
  {
    id: 'outline',
    title: '安排章节',
    steps: [
      panel('大纲', '回到目录', '在左侧选择“大纲”。带锁图标的章节由模板固定，仍可编辑其中的内容。', 'outline'),
      {
        title: added,
        panel: '大纲',
        target: '.zt-new-chapter',
        body: '在“未进入文章”旁选择“新建章节”。你可以先起草内容，稍后再将章节加入正文。',
        done: ({ paper }) =>
          !!document.querySelector(modal(added)) || paper.chapters.filter((c) => c.kind === 'body').length > 1,
      },
      {
        title: '写下章名',
        target: modal(added) + ' input',
        recover: added,
        body: '在“章节名称”中输入标题，无需添加编号。调整章节顺序时，编号会自动更新。',
        example: '观察结果',
        done: ({ paper }, el) => !!value(el) || paper.chapters.filter((c) => c.kind === 'body').length > 1,
      },
      {
        title: '创建独立草稿',
        target: modal(added) + ' button[type=submit]',
        recover: added,
        body: '选择“创建”。新章节将显示在“未进入文章”下，黄色感叹号表示该章暂不参与 PDF 排版。',
        done: ({ paper }) => paper.chapters.filter((c) => c.kind === 'body').length > 1,
      },
      {
        title: '把新章加入正文',
        target: '.zt-join',
        panel: '大纲',
        recover: added,
        body: '选择章名旁的“加入”，将新章节放到正文末尾。章节会自动编号。',
        done: ({ paper }) => paper.chapters.filter((c) => c.kind === 'body' && !c.detached).length > 1,
      },
      {
        title: goBack,
        target: '.zt-command',
        body: '选择窗口顶部的论文题目，打开搜索框。你可以按标题查找章节。',
        done: () => !!document.querySelector('.zt-quick[open]'),
      },
      {
        title: '定位到引言',
        target: '.zt-quick input',
        recover: goBack,
        body: '输入“引言”，然后选择对应的搜索结果或按 Enter 键打开该章。',
        done: ({ active }) => active?.title === '引言' && !document.querySelector('.zt-quick[open]'),
      },
    ],
  },
  {
    id: 'syntax',
    title: '写作与排版',
    steps: [
      write(
        '给内容分小节',
        '在正文末尾按两次 Enter 键。输入 `##` 和一个空格，再输入小节标题。“大纲”会自动显示小节编号。',
        '## 观察方法',
        /^## [^\s]/m,
      ),
      write(
        '再分一级',
        '在下一行输入 `###` 和一个空格，再输入标题。新标题会在“大纲”中缩进一级。',
        '### 记录时段',
        /^### [^\s]/m,
      ),
      write(
        '标出重点',
        '另起一段，在重点词的前后各输入 `**`。编辑器会以蓝色显示该词，PDF 中会显示为粗体。',
        '每天在**上午**观察。',
        /\*\*[^*\n]+\*\*/,
      ),
      write(
        '列出操作步骤',
        '空一行，分别以 `1.` 和 `2.` 开头输入两个步骤。每项占一行，英文句点后留一个空格。',
        '1. 记录人数\n2. 计算平均数',
        /^1\. .+\n2\. .+/m,
      ),
      write(
        '写上下标',
        '另起一段，在上标文字的前后各输入一个 `^`，在下标文字的前后各输入一个 `~`。',
        '面积单位为 m^2^，同时记录 CO~2~ 浓度。',
        /(?=[\s\S]*\^[^^\n]+\^)[\s\S]*~[^~\n]+~/,
      ),
      write(
        '补一条脚注',
        '在需要解释的词后输入 `^[说明]`，将“说明”替换为脚注内容。脚注会自动编号并显示在页底。',
        '观察期^[共三天]不含节假日。',
        /\^\[[^\]\n]+\]/,
      ),
      write(
        '在句子里写公式',
        '在句中输入公式，在 LaTeX 算式的前后各加一个 `$`。将鼠标指针移到公式上可预览排版效果。',
        '共记录 $n=3$ 天。',
        /(?:^|[^$])\$[^$\n]+\$(?!\$)/,
      ),
      write(
        '在句中引用章节',
        '在句中输入一个空格和 `@引`，然后选择“引言”或按 Enter 键。PDF 中会显示对应的章号。',
        '研究范围见 @引言。',
        /(?:^|\s)@引言(?:$|[。，\s])/m,
      ),
    ],
  },
  {
    id: 'workspace',
    title: '分栏和 PDF 预览',
    steps: [
      {
        title: '分两栏对照',
        target: '[aria-label="向右拆分编辑器"]',
        body: '在标签栏右侧选择“向右拆分编辑器”。两栏会同步显示同一章。选中一栏后，可从“大纲”打开其他章节。',
        done: () => !!document.querySelector('.zt-source[aria-label="源码编辑 2"]'),
      },
      {
        title: '收起右侧编辑栏',
        target: '.zt-source[aria-label="源码编辑 2"] .zt-tab[data-active=true] button[aria-label^="关闭"]',
        body: '选择右栏标签上的关闭按钮。章节内容会保留。要移动标签，可将其拖到另一栏。',
        done: () => !document.querySelector('.zt-source[aria-label="源码编辑 2"]'),
      },
      {
        title: '腾出空间写作',
        target: '[aria-label="收起 PDF 预览"]',
        body: '选择“收起 PDF 预览”，扩大写作区域。也可以拖动中间的分隔线调整两栏宽度。',
        done: () => !!document.querySelector('[aria-label="显示 PDF 预览"]'),
      },
      {
        title: '重新打开 PDF',
        target: '[aria-label="显示 PDF 预览"]',
        body: '选择“显示 PDF 预览”。编辑正文时，预览会自动定位到当前小节。',
        done: () => !!document.querySelector('.zt-pdf'),
      },
      {
        title: '观察字号和细节',
        target: '.zp-preview [title="放大"]',
        body: '在预览工具栏上选择“放大”（加号）。要跳转到其他页面，可在页码框中输入页码。',
        event: 'click',
      },
      {
        title: '让页面适应宽度',
        target: '.zp-preview [title="适应宽度"]',
        body: '选择工具栏上的缩放百分比，让页面适应预览区宽度。要检查分页位置，可选择旁边的“显示整页”。',
        event: 'click',
      },
    ],
  },
  ...resourceTour(courseExample),
  {
    id: 'references',
    title: '导入与引用文献',
    steps: [
      panel(
        '文献',
        '打开文献库',
        '在左侧选择“文献”。本次练习将粘贴两条示例文献。如果已有 `.bib` 文件，可选择底部的“导入”。',
        'references',
      ),
      {
        title: bibliography,
        panel: '文献',
        target: '.zt-reference-actions button:first-child',
        body: '在文献库底部选择“粘贴”。你可以在此添加从文献管理软件或数据库复制的 BibTeX 记录。',
        done: ({ paper }) => !!document.querySelector(modal('粘贴 BibTeX 文献')) || paper.bib.includes('gateB'),
      },
      {
        title: '粘贴两条 BibTeX 记录',
        target: 'textarea[aria-label="BibTeX 文献"]',
        recover: bibliography,
        body: '选择“复制示例”，将两条记录粘贴到“BibTeX 文献”框中。引用键 `gateA` 和 `gateB` 区分大小写。',
        example: courseExample.bib,
        done: ({ paper }, el) => ['gateA', 'gateB'].every((key) => (value(el) || paper.bib).includes(key)),
      },
      {
        title: '加入文献库',
        target: modal('粘贴 BibTeX 文献') + ' button[type=submit]',
        recover: bibliography,
        body: '选择“导入”，将记录添加到文献库。系统会跳过引用键重复的记录。导入后，还需在正文中引用文献。',
        done: ({ targets }) =>
          ['gateA', 'gateB'].every((key) => targets.some((t) => t.kind === 'bib' && t.key === key)),
      },
      {
        title: '看第一条的详情',
        target: '.zt-citation',
        panel: '文献',
        body: '选择第一条文献，查看题名和引用键。黄色感叹号表示正文尚未引用这条文献。',
        done: () => !!document.querySelector(modal('文献详情')),
      },
      {
        title: '返回正文准备引用',
        target: modal('文献详情') + ' footer button:first-child',
        body: '查看文献的引用标记 `@gateA`，然后选择“关闭”。如需更正作者或年份，可选择“查看源码”编辑 BibTeX 记录。',
        done: () => !document.querySelector(modal('文献详情')),
      },
      write(
        '引用第一条文献',
        '在正文末尾另起一段，输入“记录方法见”。留一个空格，输入 `@ga` 并选择 `gateA`。引用会显示为粉色，无需添加花括号。',
        '记录方法见 @gateA。',
        /(?:^|\s)@gateA(?![\w-])/m,
      ),
      write(
        '同时引用两条文献',
        '另起一段，在句末留一个空格，输入 `@gateA @gateB`。两个引用键之间用空格分隔，也可写成 `[@gateA; @gateB]`。两条文献旁的黄色感叹号都会消失。',
        '两项资料相互印证 @gateA @gateB。',
        /(?:^|[\s\[])@gateA;?[ \t]+@gateB(?![\w-])/m,
      ),
    ],
  },
  {
    id: 'finish',
    title: '检查、版本与导出',
    steps: [
      {
        title: '检查排版问题',
        target: '.zt-status [aria-label="论文检查"]',
        body: '选择左下角的错误和警告计数，打开“论文检查”。红色错误可能影响排版，请优先处理，再逐项核对黄色警告。',
        done: () => !!document.querySelector(modal('论文检查')),
      },
      {
        title: '看完检查结果',
        target: modal('论文检查') + ' [aria-label="关闭"]',
        body: '查看检查结果，然后选择“关闭”。选择问题可定位到相关位置。如果缺少字体，可在“设置”的“论文字体”中下载。',
        done: () => !document.querySelector(modal('论文检查')),
      },
      {
        title: '保存所有改动',
        target: '[data-guide="save"]',
        body: '选择“保存”。如果保存失败，请先检查左下角是否有红色错误。',
        done: ({ dirty }) => !dirty,
      },
      {
        title: history,
        target: '[data-guide="history"]',
        body: '选择“历史版本”，查看本次更改。提交版本时可以添加说明，方便以后比较和恢复。',
        done: () => !!document.querySelector('.zt-versions'),
      },
      {
        title: '说明这次改了什么',
        target: '.zt-versions input[aria-label="提交说明"]',
        recover: history,
        body: '在“当前改动”中展开文件，对比修改前后的内容。确认后，在“提交说明”中简要描述本次更改。',
        example: '完成入馆人数初稿',
        done: (_, el) => !!value(el),
      },
      {
        title: '给初稿留一个版本',
        target: '.zt-versions button[type=submit]',
        recover: history,
        body: '选择“提交版本”。新记录会显示在左侧。选择历史版本可查看差异，也可将其恢复到新文件夹。',
        done: () =>
          !!document.querySelector('.zt-versions .zt-version') &&
          !document.querySelector('.zt-versions .zt-pending'),
      },
      {
        title: '回到论文',
        target: 'dialog:has(.zt-versions) [aria-label="关闭"]',
        body: '选择“关闭”，返回论文。版本记录保存在本地论文文件夹中。备份时请复制整个文件夹。',
        done: () => !document.querySelector('.zt-versions'),
      },
      {
        title: '导出第一份 PDF',
        target: '[data-guide="export"]',
        body: '选择“导出 PDF”，然后选择保存位置。提交前请核对封面、目录和图表编号。匿名评阅时，请确认导出的文件不含真实姓名。',
        done: ({ exported }) => exported,
      },
    ],
  },
];
