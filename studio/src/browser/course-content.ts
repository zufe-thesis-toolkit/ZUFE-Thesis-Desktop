import { inlineTokens } from '../common/markdown';
import { proseLines } from '../common/images';
import { keywordProblem } from '../common/keywords';
import { courseExample } from '../common/practice';
import { resourceTour } from './resource-tour';
import type { CourseStep, Lesson } from './tour-types';

const value = (el: HTMLElement | null) => (el as HTMLInputElement | null)?.value.trim() ?? '';
const modal = (kind: string) => 'dialog[data-title="' + kind + '"]';
const added = '新建章节';
const bibliography = '粘贴练习文献';
const goBack = '搜索写过的章节';
// Only the current exercise counts. Fenced examples and inline code can
// contain the exact same punctuation without producing the requested style.
type Exercise =
  | RegExp
  | readonly ('strong' | 'emph' | 'code' | 'sup' | 'sub' | 'note' | 'tex' | 'ref' | 'citations' | 'group')[];
function recognized(text: string, pattern: Exercise) {
  const lines = text.split(/\r?\n/);
  const visible = Array<string>(lines.length).fill('');
  const found = new Set<string>();
  proseLines(lines, (row, i) => {
    if (pattern instanceof RegExp) {
      visible[i] = row;
      return;
    }
    for (const match of inlineTokens(row)) {
      for (const kind of pattern) {
        if (kind === 'group') {
          if (/^@gateA;[ \t]+@gateB$/.test(match.groups?.citations ?? '')) found.add(kind);
          continue;
        }
        const token = match.groups?.[kind];
        if (!(kind === 'code' ? token?.slice(1, -1) : token)?.trim()) continue;
        if (kind === 'ref' && (token !== '引言' || (match.index > 0 && !/\s/.test(row[match.index - 1]))))
          continue;
        if (kind === 'citations' && token !== '@gateA') continue;
        found.add(kind);
      }
    }
  });
  return pattern instanceof RegExp ? pattern.test(visible.join('\n')) : pattern.every((k) => found.has(k));
}
const write = (
  title: string,
  body: string,
  example: string,
  pattern: Exercise,
  description: string,
): CourseStep => ({
  title,
  body,
  target: 'editor',
  feedback: { target: 'text', description },
  example,
  done: ({ text }) => recognized(text, pattern),
});
const panel = (name: string, title: string, body: string, key = name): CourseStep => ({
  title,
  body,
  target: '.zt-rail [aria-label="' + name + '"]',
  done: (ctx) => ctx.panel === key,
});
export const course: Lesson[] = [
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
        feedback: { target: 'author', description: '封面上的姓名已更新。你可以继续修改，核对后再继续。' },
        panel: '属性',
        target: '[data-guide="author"]',
        body: '在“姓名”中输入一个虚构的名字，观察右侧封面。正式论文会自动保存属性，沙箱中的更改仅在本次练习有效。',
        example: '小周',
        done: ({ paper }) => !!String(paper.info.author ?? '').trim(),
      },
      ...(['中文', '英文'] as const).map((lang, i): CourseStep => ({
        title: '添加' + lang + '关键词',
        feedback: {
          target: i ? 'keywords-en' : 'keywords-cn',
          description: lang + '关键词已排在摘要下方。你可以再添加一个关键词，观察分隔符的变化。',
        },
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
        feedback: {
          target: 'chapter',
          description: '新章节已加入正文。对照左侧大纲和右侧标题，查看自动生成的章号。',
        },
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
        '章名由大纲管理。在引言中输入 `##` 和一个空格，再输入至少两个字的小节标题。“大纲”会自动显示小节编号。',
        '## 观察方法',
        /^ {0,3}##[ \t]+(?=[^#\s])(?=.*[\p{L}\p{N}].*[\p{L}\p{N}])/mu,
        '这是刚写的小节。井号变成了节号，目录也会同步更新。',
      ),
      write(
        '再分一级',
        '在下一行输入 `###` 和一个空格，再输入至少两个字的标题。新标题会在“大纲”中缩进一级。',
        '### 记录时段',
        /^ {0,3}###[ \t]+(?=[^#\s])(?=.*[\p{L}\p{N}].*[\p{L}\p{N}])/mu,
        '小节下增加了一级编号。对照两级标题的字号和编号。',
      ),
      write(
        '标出重点',
        '另起一段，在重点词的前后各输入 `**`。编辑器会以蓝色显示该词，PDF 中会显示为粗体。',
        '每天在**上午**观察。',
        ['strong'],
        '星号内的文字已加粗，星号本身不会印出来。',
      ),
      write(
        '让文字倾斜',
        '另起一段，在要强调的词语两侧各加一个星号。请在右侧查看斜体效果。',
        '记录单位为 *visits*。',
        ['emph'],
        '星号内的文字使用了斜体。试试改成英文，更容易看清倾斜效果。',
      ),
      write(
        '标记行内代码',
        '在变量名前后各加一个英文反引号。多行程序的写法见“代码”模块。',
        '变量 `counts` 存放每日人数。',
        ['code'],
        '反引号内的变量以等宽字体排版，反引号本身不会显示。',
      ),
      write(
        '列出操作步骤',
        '空一行，分别以 `1.` 和 `2.` 开头输入两个步骤。每项占一行，英文句点后留一个空格。',
        '1. 记录人数\n2. 计算平均数',
        /^1\. [ \t]*\S[^\n]*\n2\. [ \t]*\S/m,
        '两项内容各占一行。查看编号和正文的缩进。',
      ),
      write(
        '写上下标',
        '另起一段，在上标文字的前后各输入一个 `^`，在下标文字的前后各输入一个 `~`。',
        '面积单位为 m^2^，同时记录 CO~2~ 浓度。',
        ['sup', 'sub'],
        '对比上下标与普通文字的高度和大小。',
      ),
      write(
        '补一条脚注',
        '在需要解释的词后输入 `^[说明]`，将“说明”替换为脚注内容。脚注会自动编号并显示在页底。',
        '观察期^[共三天]不含节假日。',
        ['note'],
        '正文中出现了脚注序号，说明文字排在本页底部。',
      ),
      write(
        '在句子里写公式',
        '在句中输入公式，在 LaTeX 算式的前后各加一个 `$`。将鼠标指针移到公式上可预览排版效果。',
        '共记录 $n=3$ 天。',
        ['tex'],
        '公式和文字排在同一行，两侧的美元符号不会显示。',
      ),
      write(
        '在句中引用章节',
        '在句中输入一个空格和 `@引`，然后选择“引言”或按 Enter 键。PDF 中会显示对应的章号。',
        '研究范围见 @引言。',
        ['ref'],
        '章名引用已变为对应章号，编号会随大纲顺序更新。',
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
        '在句末留一个空格，使用英文方括号包住引用键。输入 `[@gateA]`，正文里的文献键会变成粉色。',
        '记录方法见 [@gateA]。',
        ['citations'],
        '引用键已变为文献编号，完整条目列在参考文献中。',
      ),
      write(
        '同时引用两条文献',
        '将两条引用放在同一对英文方括号内。用英文分号和一个空格隔开，每条都要保留 `@`。查看右侧自动生成的编号。',
        '两项资料相互印证 [@gateA; @gateB]。',
        ['group'],
        '两个引用键已排成一组编号。英文分号只用于分隔源码里的文献。',
      ),
    ],
  },
];
