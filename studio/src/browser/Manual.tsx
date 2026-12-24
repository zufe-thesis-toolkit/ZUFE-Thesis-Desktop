import * as React from 'react';
import {
  BookOpen,
  ChevronRight,
  FlaskConical,
  GraduationCap,
  ListTree,
  PanelsTopLeft,
  TextCursorInput,
  type LucideIcon,
} from 'lucide-react';
import { courseExample } from '../common/practice';
import { course } from './course-content';
import { Sample } from './Course';
import type { Lesson, Topic } from './tour-types';
import { icons, Confirm } from './ui';
import '../../src/browser/manual.css';

type Entry = {
  icon: LucideIcon;
  title: string;
  summary: string;
  steps: [string, string, string?][];
};

const topics: Record<Topic, Entry> = {
  outline: {
    icon: ListTree,
    title: '章节与大纲',
    summary: '新建、排序、移动和恢复章节',
    steps: [
      [
        '新建一章',
        '在左侧打开“大纲”，选择“未进入文章”旁的“新建章节”。只输入章名，编号由应用生成。新章可以先写，黄色感叹号表示暂不参与排版。',
      ],
      [
        '调整顺序',
        '单击“加入”将章节放到正文末尾，或将它拖到“已在文章内”的目标位置。右键单击章名可重命名或移出文章。移出的章节仍保留原文。',
      ],
      ['添加附录', '在“附录”分组中添加附录。拖动即可调整顺序，附录字母会自动更新。'],
      [
        '识别固定部分',
        '带锁的摘要、结论、致谢可以编辑。切换到本科专业实践或匿名稿时，致谢会隐藏。恢复原来的论文类型并关闭匿名稿后，内容会重新出现。',
      ],
      [
        '引用章号',
        '在句子里输入空格和 @，按章名筛选并选择章节。章节顺序改变时，PDF 中的编号会跟着更新。',
        '研究范围见 @引言。',
      ],
    ],
  },
  syntax: {
    icon: TextCursorInput,
    title: '文字与语法',
    summary: '多级标题、加粗、斜体、代码和脚注',
    steps: [
      [
        '划分小节',
        '一级标题由大纲中的章名生成。从两个井号开始写小节，每深入一级多加一个井号，最多六个。井号后留一个空格。段落之间空一行。',
        '## 计数方法\n\n### 观察时段\n\n记录工作日的入馆人数。',
      ],
      [
        '突出重点',
        '两侧各用两个星号表示加粗，各用一个星号表示斜体。标记与文字之间不用加空格。',
        '**上午九点**开始计数，单位为 *visits*。',
      ],
      [
        '写代码',
        '短变量名两侧各加一个英文反引号。多行代码用三个反引号围住，在开头指定语言，末尾的三个反引号独占一行。完成后，代码块会收进代码库。',
        '变量 `counts` 存放人数。\n\n```python\ncounts = [120, 150, 180]\nprint(sum(counts))\n```',
      ],
      [
        '写上标、下标和脚注',
        '用成对的 ^ 包住上标，用成对的 ~ 包住下标。脚注写在 ^ 后的英文方括号里，页底会自动编号。',
        '面积单位为 m^2^。记录 CO~2~ 浓度。^[每天测量一次]',
      ],
      ['列出步骤', '数字后输入英文句点和一个空格，每项占一行。', '1. 记录人数\n2. 计算平均数'],
    ],
  },
  images: {
    icon: icons.figure,
    title: '图片',
    summary: '导入、图注、宽度和图号引用',
    steps: [
      [
        '导入图片',
        '选择左侧“图片 → 导入图片”，或把 PNG、JPEG、SVG、WebP 文件拖入图片库。给图片取一个便于搜索的名称，例如“入口示意图”。',
      ],
      [
        '管理原图',
        '单击图片放大预览。右键单击图片，或选择图片旁的齿轮打开“图片设置”。改名会更新文件名和文中的标记，图注可单独设置。图片随论文保存在项目内，移动论文时请复制整个文件夹。',
      ],
      [
        '把图片放进正文',
        '在空行输入 @ 和图片名称，选择“插入图片”。也可以从上方的图片库拖到正文。带花括号的标记会显示整张图片。',
        '{@入口示意图}',
      ],
      [
        '修改图注和大小',
        '选择正文标记旁的“点此进行设置”或齿轮。也可以在左侧“正文中的图片”中找到对应小节，选择该行的齿轮。填写图注，无需手写编号。',
      ],
      [
        '按百分比缩放',
        '在“图片宽度”中输入 1 到 100 的整数，或使用上下箭头微调。75 表示原宽度的 75%，100 恢复原样。无效输入会保留上次的有效值。同一张图可逐处设置。',
      ],
      [
        '用相对引用显示图号',
        '先插入图片，再输入空格和 @，选择“引用图片”，或从下方“正文中的图片”拖入句子。去掉花括号只显示图号，调整顺序后自动更新。',
        '入口位置见 @入口示意图。',
      ],
    ],
  },
  tables: {
    icon: icons.table,
    title: '表格',
    summary: '录入数据、合并单元格、表注和表号',
    steps: [
      [
        '创建表格',
        '在左侧选择“表格 → 新建表格”，填写名称并录入表头和数据。也可以导入 CSV 或 TSV，或复制电子表格中的一块区域，粘贴到左上角单元格。',
        courseExample.table.rows.map((row) => row.join('\t')).join('\n'),
      ],
      [
        '调整单元格',
        '拖选多个单元格，选择左对齐、居中或右对齐。选中相邻区域后可合并，选中已合并的单元格可拆分。选中表头可设置斜线方向和两侧文字。',
      ],
      [
        '管理表格',
        '选择“添加到表格库”。单击条目预览，选择齿轮修改名称、格式或数据。修改库里的数据会更新正文中使用这张表的各处。',
      ],
      ['插入表格', '输入 @，按名称选择“插入表格”，或将表格库中的条目拖到正文空行。', '{@每日人数}'],
      [
        '设置表注，引用表号',
        '选择正文标记旁的“点此进行设置”，或选择“正文中的表格”里对应条目的齿轮，填写本处表注。在句中选择“引用表格”，表号会随顺序更新。',
        '每日记录见 @每日人数。',
      ],
    ],
  },
  equations: {
    icon: icons.equation,
    title: '公式',
    summary: '行内公式、独立公式和式号',
    steps: [
      [
        '写行内公式',
        '用一对美元符号包住 LaTeX 公式。将指针移到源码上可查看公式，行内公式不单独编号。',
        '共观察 $n=3$ 天。',
      ],
      [
        '写独立公式',
        '选择“公式 → 新建公式”，输入名称和 LaTeX 源码，预览后添加。在正文空行输入 @ 并选择“插入公式”。也可直接输入下面的完整公式，应用会把它收起为一条标记。',
        '$$' + courseExample.equation.source + '$$',
      ],
      [
        '编辑和引用',
        '在公式旁选择齿轮，修改名称和源码。花括号表示展示公式，句中引用只显示式号。公式无需题注。',
        '{@日均人数}\n\n计算方法见 @日均人数。',
      ],
    ],
  },
  code: {
    icon: icons.code,
    title: '代码',
    summary: '代码库、语言、围栏、题注和编号',
    steps: [
      [
        '添加代码',
        '选择“代码 → 新建代码”，输入名称“均值计算”，选择 Python，把下面的两行粘贴到“代码内容”。应用只会排版代码，不会运行它。',
        courseExample.code.source,
      ],
      [
        '在正文直接输入',
        '也可另起一段输入带语言名称的代码围栏。最后三个反引号独占一行。代码会自动进入代码库。',
        '```python\nprint("Hello")\n```',
      ],
      [
        '插入并编辑',
        '从代码库拖入正文，或输入 @ 并选择“插入代码”。单击库中条目可预览，选择齿轮可修改名称、语言和源码。',
        '{@均值计算}',
      ],
      [
        '设置题注，引用编号',
        '选择正文标记旁的“点此进行设置”，或选择“正文中的代码”里对应条目的齿轮，填写题注。在句中选择“引用代码”即可显示编号。',
        '计算过程见 @均值计算。',
      ],
    ],
  },
  references: {
    icon: icons.bib,
    title: '文献',
    summary: 'BibTeX、自动检查、单篇和多篇引用',
    steps: [
      [
        '添加文献',
        '在“文献”底部选择“导入”读取 .bib 文件，或选择“粘贴”添加 BibTeX 记录。单击条目查看详情，选择“查看源码”可修改信息。示例包含两条模拟文献，引用键 gateA 和 gateB 区分大小写。',
        courseExample.bib,
      ],
      [
        '引用一篇',
        '在正文里输入英文左方括号 [，再输入 @ 搜索文献。选中对应的引用键，最后补上 ]。引用键会显示为粉色，PDF 会自动编号。',
        '记录方法见 [@gateA]。',
      ],
      [
        '同时引用多篇',
        '所有文献共用一对英文方括号。每个键前都要有 @，键与键之间输入英文分号和一个空格。不要使用中文分号或逗号。',
        '两项资料相互印证 [@gateA; @gateB]。',
      ],
      [
        '检查文献',
        '黄色感叹号表示正文尚未引用。打开“自动检查”，勾选文献类型并选择必填字段。缺项会标红，单击提示可跳到源码。请在导出前补齐并核对原始资料。',
      ],
    ],
  },
  properties: {
    icon: icons.properties,
    title: '论文属性',
    summary: '论文类型、个人信息、关键词和匿名稿',
    steps: [
      [
        '填写封面',
        '打开“属性”，在“基本信息”选择论文类型，补齐题目和日期。在“个人信息”里填写姓名、学号、学院和指导教师。正式论文的属性会自动保存。',
      ],
      [
        '添加关键词',
        '每输入一个关键词就按 Enter。中英文分别填写。红色标签表示内容需要检查。使用标签上的关闭按钮移除关键词，可撤销或重做。',
      ],
      [
        '准备匿名稿',
        '在“提交设置”中启用匿名稿，再检查右侧预览。匿名稿会隐藏致谢。单独导出的评阅表可能包含个人信息，盲审时请只提交主 PDF。',
      ],
    ],
  },
  workspace: {
    icon: PanelsTopLeft,
    title: '编辑与预览',
    summary: '分栏、双向定位、保存和导出',
    steps: [
      [
        '对照两个章节',
        '在标签栏中选择“向右拆分编辑器”，选中一栏再从“大纲”切换章节。拖动中间的分隔线调整宽度。关闭标签不会删除内容。',
      ],
      [
        '定位原文',
        '选中左侧文字，右侧会高亮对应内容。单击或选中 PDF 中的文字可回到相应源码。选择预览工具栏的“适应宽度”或“显示整页”调整视图。',
      ],
      [
        '保存正式论文',
        '保存图标上的黄点表示还有改动。按 ⌘S（Windows 上按 Ctrl+S）或选择“保存”。自动预览不代表已保存。沙箱仅用于练习。',
      ],
      [
        '导出 PDF',
        '先打开左下角的“论文检查”修正错误，再选择“导出 PDF”。完成后可直接打开 PDF 或定位到所在文件夹。',
      ],
    ],
  },
};

export interface ManualProps {
  startSandbox: (lesson?: Lesson) => void;
  inSandbox: boolean;
  busy: boolean;
}

export function Manual({ startSandbox, inSandbox, busy }: ManualProps) {
  const [pending, confirm] = React.useState<{ lesson?: Lesson }>();
  const launch = (lesson?: Lesson) => (inSandbox ? confirm({ lesson }) : startSandbox(lesson));
  return (
    <div className="zt-manual">
      <div className="zt-manual-start">
        <h3>
          <BookOpen size={17} aria-hidden="true" />
          使用手册
        </h3>
        <button type="button" className="zt-primary" disabled={busy} onClick={() => launch()}>
          <FlaskConical size={15} aria-hidden="true" />
          {inSandbox ? '重置沙箱工作区' : '启动沙箱工作区'}
        </button>
      </div>
      <p>展开主题查看步骤或跟练。沙箱内置完整范文，可自由编辑，退出后重置。</p>
      {(Object.keys(topics) as Topic[]).map((id) => {
        const { icon: Icon, title, summary, steps } = topics[id];
        const lesson = course.find((item) => item.id === id)!;
        return (
          <details
            key={id}
            name="manual-topic"
            onToggle={(event) => {
              const row = event.currentTarget;
              if (row.open) row.scrollIntoView({ block: 'nearest' });
            }}
          >
            <summary>
              <ChevronRight size={15} aria-hidden="true" />
              <Icon size={16} aria-hidden="true" />
              <strong>{title}</strong>
              <small>{summary}</small>
            </summary>
            <div className="zt-manual-content">
              <button
                type="button"
                className="zt-link"
                aria-label={'在沙箱中跟练 · ' + title}
                disabled={busy}
                onClick={() => launch(lesson)}
              >
                <GraduationCap size={16} aria-hidden="true" />
                在沙箱中跟练
              </button>
              <ol>
                {steps.map(([label, text, example]) => (
                  <li key={label}>
                    <strong>{label}</strong>
                    <p>{text}</p>
                    {example && <Sample text={example} />}
                  </li>
                ))}
              </ol>
            </div>
          </details>
        );
      })}
      {pending && (
        <Confirm
          icon="sandbox"
          title="重置本次练习？"
          message="当前沙箱的改动将被清除。你的正式论文不受影响。"
          action={pending.lesson ? '开始跟练' : '重置沙箱'}
          onClose={() => confirm(undefined)}
          onAction={() => {
            confirm(undefined);
            startSandbox(pending.lesson);
          }}
        />
      )}
    </div>
  );
}
