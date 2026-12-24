import { proseLines } from '../common/images';
import { manuscriptNames } from '../common/names';
import type { Target } from '../common/protocol';
import type { CourseStep, Lesson, TourContext } from './tour-types';

type Resource = '图片' | '表格' | '公式' | '代码';
type Captioned = Exclude<Resource, '公式'>;
const kinds = { 图片: 'figure', 表格: 'table', 公式: 'equation', 代码: 'code' } as const;
const captionLabels = { 图片: '图注', 表格: '表注', 代码: '题注' };
const selector = (action: string, page: Resource) => '[data-guide="' + action + '-' + page + '"]';
const input = (el: HTMLElement | null) => (el as HTMLInputElement | null)?.value?.trim() ?? '';
const open = (el: HTMLElement | null, action: string, page: Resource) =>
  !!el?.ownerDocument.querySelector('dialog[open] ' + selector(action, page));

function hasItem(ctx: TourContext, page: Exclude<Resource, '图片'>) {
  if (page === '表格') return !!ctx.paper.tables?.length;
  return !!ctx.paper.blocks?.some((b) => b.kind === kinds[page]);
}

function placements(ctx: TourContext, page: Resource) {
  return ctx.targets.filter((t) => t.kind === kinds[page] && (t.assetPath || t.table || t.block));
}

// Use the student's own resource names and the editor's actual reference parser.
// A placement, an email address or an example inside code must not count as a citation.
function cited(ctx: TourContext, page: Resource) {
  const placed = new Set(placements(ctx, page).map((t) => t.key));
  if (!placed.size || !ctx.text.includes('@')) return false;
  const names = manuscriptNames(ctx.paper, ctx.targets);
  let found = false;
  proseLines(ctx.text.split('\n'), (line) => {
    if (found) return;
    found = names
      .mentions(line)
      .some(
        ({ key, block, from, to }) =>
          !block &&
          placed.has(key) &&
          (from === 0 || !/[\p{L}\p{N}_@{]/u.test(line[from - 1])) &&
          /[\p{L}\p{N}]/u.test(line.slice(0, from) + line.slice(to)),
      );
  });
  return found;
}

function panel(page: Resource, body: string): CourseStep {
  return {
    title: '打开「' + page + '」',
    body,
    target: '.zt-rail [aria-label="' + page + '"]',
    done: (ctx) => ctx.panel === page,
  };
}

function createItem(page: Exclude<Resource, '图片'>, name: string): CourseStep[] {
  const create = '新建' + page;
  return [
    {
      title: create,
      body: '选择“' + create + '”。先填写名称和内容，稍后再将' + page + '插入正文。',
      target: selector('create', page),
      panel: page,
      done: (ctx, el) => hasItem(ctx, page) || open(el, 'name', page),
    },
    {
      title: '给' + page + '取名',
      body: '在“' + page + '名称”中输入便于搜索和引用的名称，例如“' + name + '”。无需输入 `@`。',
      target: selector('name', page),
      panel: page,
      recover: create,
      example: name,
      done: (ctx, el) => hasItem(ctx, page) || (!!input(el) && el?.getAttribute('aria-invalid') !== 'true'),
    },
  ];
}

function source(page: '代码' | '公式', example: string, body: string): CourseStep {
  return {
    title: page === '公式' ? '输入分数算式' : '粘贴两行程序',
    body,
    target: selector('source', page),
    panel: page,
    recover: '新建' + page,
    example,
    done: (ctx, el) => hasItem(ctx, page) || !!input(el),
  };
}

function submit(page: Exclude<Resource, '图片'>, body: string): CourseStep {
  return {
    title: page === '表格' ? '添加到表格库' : '添加' + page,
    body,
    target: selector('add', page),
    panel: page,
    recover: '新建' + page,
    done: (ctx) => hasItem(ctx, page),
  };
}

function place(page: Resource, body: string): CourseStep {
  return {
    title: '把' + page + '放进正文',
    body,
    target: selector('place', page),
    fromLibrary: true,
    feedback: {
      target: 'block',
      kind: kinds[page],
      description: {
        图片: '花括号让整张图片出现在正文中。接下来可以修改下方的图注。',
        表格: '表头和数据已排成表格。看看“人数”这一列，数字已按刚才的设置靠右对齐。',
        公式: '算式已单独成行并自动编号，分子和分母分别排在分数线两侧。',
        代码: '程序按原来的换行和缩进排版。接下来可以修改题注。',
      }[page],
    },
    panel: page,
    recover: page === '图片' ? undefined : '新建' + page,
    done: (ctx) => placements(ctx, page).length > 0,
  };
}

function nameOf(t: Target) {
  return (
    t.table?.name ??
    t.block?.name ??
    t.assetPath
      ?.split('/')
      .at(-1)
      ?.replace(/\.[^.]+$/, '') ??
    t.displayName
  );
}

function captionSteps(page: Captioned, example: string): CourseStep[] {
  const noun = captionLabels[page];
  const edit = '打开这一处的' + noun + '设置';
  const changed = (ctx: TourContext) =>
    placements(ctx, page).some((t) => {
      const caption = page === '代码' ? t.caption : t.title;
      return !!caption?.trim() && caption !== nameOf(t);
    });
  return [
    {
      title: edit,
      body:
        '在“正文中的' +
        page +
        '”下，选择刚插入的' +
        page +
        '右侧的齿轮图标。上方的资源库用于管理内容，下方的列表显示内容在正文中的位置。',
      target: selector('caption', page),
      panel: page,
      recover: '把' + page + '放进正文',
      done: (ctx, el) => changed(ctx) || open(el, 'caption-input', page),
    },
    {
      title: '写一条' + noun,
      body:
        '在“' +
        noun +
        '”中用简短的说明替换原有文字。说明会显示在' +
        page +
        (page === '图片' ? '下方' : '上方') +
        '，编号会自动添加。',
      target: selector('caption-input', page),
      panel: page,
      recover: edit,
      example,
      done: (ctx, el) =>
        changed(ctx) || (!!input(el) && !placements(ctx, page).some((t) => nameOf(t) === input(el))),
    },
    {
      title: '确认' + noun,
      body: '选择“确定”，仅更新此处的' + noun + '。在其他位置插入相同的' + page + '时，可以单独填写说明。',
      target: selector('caption-save', page),
      feedback: {
        target: 'block',
        kind: kinds[page],
        description:
          noun +
          '已出现在' +
          page +
          (page === '图片' ? '下方。' : '上方。') +
          '对照刚输入的文字和自动生成的编号。',
      },
      panel: page,
      recover: edit,
      done: changed,
    },
  ];
}

function imageSettings(): CourseStep[] {
  const edit = '从正文打开图注设置';
  const resized = (ctx: TourContext) => placements(ctx, '图片').some((t) => (t.width ?? 100) < 100);
  return [
    {
      title: edit,
      panel: '图片',
      body: '选择正文标记旁的“点此进行设置”。如果编辑区较窄，请选择标记旁的齿轮。这里也能看到刚才在左侧设置的图注。',
      target: '.zt-caption-link',
      done: () => !!document.querySelector('dialog[open] #zt-figure-width'),
    },
    {
      title: '缩小图片',
      panel: '图片',
      target: '#zt-figure-width',
      recover: edit,
      body: '在“图片宽度”中输入 75，图片会按原宽度的 75% 显示。可输入 1 到 100 的整数，或使用上下箭头微调。',
      example: '75',
      done: (ctx, el) => resized(ctx) || /^[1-9][0-9]?$/.test(input(el)),
    },
    {
      title: '应用图片宽度',
      feedback: {
        target: 'block',
        kind: 'figure',
        description: '图片已按所选百分比等比例缩小，图注和图号保持不变。',
      },
      target: selector('caption-save', '图片'),
      panel: '图片',
      recover: edit,
      body: '选择“确定”。在右侧 PDF 中查看缩小后的图片，确认图注仍然保留。',
      done: resized,
    },
  ];
}

function renamePicture(original: string): CourseStep[] {
  const settings = '打开图片设置';
  const dialog = 'dialog[open][data-title="图片设置"]';
  return [
    {
      title: settings,
      panel: '图片',
      target: '.zt-gallery button[aria-label^="图片设置 "]',
      body: '选择上方“图片库”中原图旁的齿轮，或在日常编辑时右键单击原图。这里管理的是图片名称。',
      done: () => !!document.querySelector(dialog),
    },
    {
      title: '更改图片名称',
      target: dialog + ' input',
      recover: settings,
      body: '换一个便于检索的名称。使用正式论文时，保存后图片文件也会一同改名。',
      example: '入馆路线',
      done: (_, el) => !!input(el) && input(el) !== original && el?.getAttribute('aria-invalid') !== 'true',
    },
    {
      title: '同步更新正文中的名称',
      target: dialog + ' button[type=submit]',
      recover: settings,
      body: '选择“确定”，查看正文里两处名称的变化。图注和宽度仍沿用刚才的设置。',
      done: (ctx) =>
        placements(ctx, '图片').some((t) => nameOf(t) !== original) && !document.querySelector(dialog),
    },
  ];
}

function cite(page: Resource, body: string): CourseStep {
  return {
    title: '在句子里引用' + page + '编号',
    body,
    target: selector('cite', page),
    fromLibrary: true,
    feedback: { target: 'text', description: '这里仅显示' + page + '编号。对照上方用花括号插入的完整内容。' },
    panel: page,
    recover: '把' + page + '放进正文',
    done: (ctx) => cited(ctx, page),
  };
}

const gridCell = (row: number, column: number) => '.zt-table-form input[data-at="' + row + '-' + column + '"]';
function tableStep(
  title: string,
  body: string,
  target: string,
  check: (el: HTMLElement) => boolean,
  example?: string,
): CourseStep {
  return {
    title,
    body,
    target,
    confirm: true,
    example,
    panel: '表格',
    recover: '新建表格',
    done: (ctx, el) => hasItem(ctx, '表格') || !!(el && check(el)),
  };
}

export function resourceTour(sample: typeof import('../common/practice').courseExample): Lesson[] {
  const { image, table, equation, code } = sample;
  return [
    {
      id: 'images',
      title: '放入图片，写图注，引用图号',
      steps: [
        panel('图片', '选择左侧的“图片”。上方的图片库保存原图，下方的列表显示图片在正文中的位置。'),
        {
          title: '选择示例图片',
          panel: '图片',
          target: '[data-guide="sample-image"]',
          body: '选择“导入示例图片”。写自己的论文时，可用上方的“导入图片”选择本机文件，或将图片拖到图片库。',
          done: ({ paper }) =>
            !!document.querySelector('dialog[data-title="导入图片"]') || !!paper.imagePaths?.length,
        },
        {
          title: '确认图片名称',
          panel: '图片',
          target: 'dialog[data-title="导入图片"] button[type=submit]',
          recover: '选择示例图片',
          body: '选择“导入”，将“入口示意图”加入图片库。之后可以右键单击图片，在“图片设置”中改名。',
          done: ({ paper }) => !!paper.imagePaths?.length,
        },
        place(
          '图片',
          '将“图片库”中的图片拖到正文中蓝色虚线标出的空行。编辑器中会显示 `{@入口示意图}`，PDF 中会显示整张图片。',
        ),
        ...captionSteps('图片', image.caption),
        ...imageSettings(),
        cite(
          '图片',
          '在虚线框中输入“入口位置见”，再将“正文中的图片”下的记录拖到“见”后。`@入口示意图` 引用图号，`{@入口示意图}` 插入整张图片。',
        ),
        ...renamePicture(image.name),
      ],
    },
    {
      id: 'tables',
      title: '录入数据，排好表格',
      steps: [
        panel('表格', '在左侧选择“表格”。本次练习将用两列记录日期和入馆人数。以后可在“表格库”中修改数据。'),
        ...createItem('表格', table.name),
        tableStep(
          '从左上角粘贴数据',
          '选择“复制示例”，选中左上角的表头单元格，按 Ctrl+V（Mac 上按 ⌘V）。也可在首行依次输入“日期”和“人数”，在第二行输入“周一”和“120”。',
          gridCell(0, 0),
          (el) =>
            [0, 1].every((r) =>
              [0, 1].every(
                (c) => !!el.ownerDocument.querySelector<HTMLInputElement>(gridCell(r, c))?.value.trim(),
              ),
            ),
          table.rows.map((row) => row.join('\t')).join('\n'),
        ),
        tableStep(
          '选中人数',
          '选中“人数”列中的第一个数字。要同时选中三个数字，可从 120 向下拖到 180。',
          gridCell(1, 1),
          (el) => el.closest('td')?.getAttribute('aria-selected') === 'true',
        ),
        tableStep(
          '让数字靠右对齐',
          '选择“右对齐”。所选数字会在单元格中靠右显示。请确保选区包含“人数”列中的第一个数字。',
          '.zt-table-form [aria-label="右对齐"]',
          (el) => el.ownerDocument.querySelector<HTMLInputElement>(gridCell(1, 1))?.style.textAlign === 'right',
        ),
        submit('表格', '核对表头和人数，然后选择“添加到表格库”。你可以在正文的多个位置使用这张表格。'),
        place(
          '表格',
          '在正文末尾另起一段，将“表格库”中的表格拖到空行。也可以输入 `@` 搜索表名，再选择“插入表格”。示例表格会显示为 `{@每日人数}`。',
        ),
        ...captionSteps('表格', table.caption),
        cite(
          '表格',
          '在虚线框中输入“每日记录见”，再将“正文中的表格”下的记录拖到“见”后。也可输入一个空格和 `@`，搜索表名并选择“引用表格”。',
        ),
      ],
    },
    {
      id: 'equations',
      title: '写独立公式，引用式号',
      steps: [
        panel('公式', '在左侧选择“公式”。这里可以管理单独成行、有编号的公式。行内公式仍在正文中用一对 `$` 标记。'),
        ...createItem('公式', equation.name),
        source(
          '公式',
          equation.source,
          '将示例粘贴到“LaTeX 源码”中，无需添加 `$`。`\\frac` 后的第一组花括号表示分子，第二组表示分母。可在下方预览分数。',
        ),
        submit(
          '公式',
          '核对预览中的算式和结果，然后选择“添加公式”。示例中三天共 450 人，日均 150 人。结果需自行填写。',
        ),
        place(
          '公式',
          '在正文末尾另起一段，将公式本身拖到空行。`{@日均人数}` 会在 PDF 中显示为算式和编号。选择公式旁的齿轮图标可修改算式。',
        ),
        cite('公式', '在虚线框中输入“计算方法见”。将公式下方标有章节的记录拖到“见”后，在句中引用公式编号。'),
        {
          title: '让手写公式自动收起',
          feedback: { target: 'text', description: '新算式已排在下方，编号接着上一条公式。' },
          body: '在正文末尾另起一段，粘贴整行示例。算式前后各有两个 `$`。编辑器会将算式折叠为带花括号的标记，并将其添加到左侧公式列表。',
          target: 'editor',
          panel: '公式',
          example: '$$120+150+180=450$$',
          done: (ctx) => new Set(placements(ctx, '公式').map((t) => t.block?.key)).size >= 2,
        },
      ],
    },
    {
      id: 'code',
      title: '展示代码，设置题注',
      steps: [
        panel('代码', '在左侧选择“代码”。本次练习将使用示例代码展示平均数的计算过程，无需编程经验。'),
        ...createItem('代码', code.name),
        source(
          '代码',
          code.source,
          '将“语言”保留为“Python”，将示例粘贴到“代码内容”中。第一行记录三天的人数，第二行计算平均值。软件只展示代码，不会运行程序。',
        ),
        submit(
          '代码',
          '确认示例分为两行，然后选择“添加代码”。在“代码库”中修改代码后，正文中使用这段代码的各处都会更新。',
        ),
        place(
          '代码',
          '在正文末尾另起一段，将“代码库”中的代码拖到空行。编辑器中会显示 `{@均值计算}`，PDF 中会显示完整代码。',
        ),
        ...captionSteps('代码', code.caption),
        cite(
          '代码',
          '在虚线框中输入“计算过程见”，再将“正文中的代码”下带题注的记录拖到“见”后。句中只会显示代码编号。',
        ),
        {
          title: '用代码围栏插入程序',
          feedback: {
            target: 'text',
            description: '代码围栏已收起。右侧只显示程序内容，左侧代码库中也多了一条记录。',
          },
          body: '在空行粘贴示例。首行是三个英文反引号和语言名，最后一行只有三个反引号。代码会自动进入代码库，正文会留下插入标记。',
          target: 'editor',
          panel: '代码',
          example: '```python\nprint("Hello")\n```',
          done: (ctx) => new Set(placements(ctx, '代码').map((t) => t.block?.key)).size >= 2,
        },
      ],
    },
  ];
}
