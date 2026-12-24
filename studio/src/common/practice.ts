// Only the independent practice project gets this example image.
export const practiceTitle = '三天的入馆人数';
export const practiceImage = '入口示意图';
export const entrance = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="176" viewBox="0 0 520 176">
  <rect width="520" height="176" fill="white"/>
  <g stroke="#334b63" stroke-width="3" fill="#edf2f6">
    <path d="M24 120V18h472v102H294m-68 0H24"/>
    <path d="M146 18v102m228 0V18M146 68h60m108 0h60" fill="none"/>
    <path d="M260 165V94m-13 13 13-13 13 13" stroke="#0067ac" stroke-width="6" fill="none"/>
  </g>
  <g font-family="SimSun,serif" font-size="22" text-anchor="middle" fill="#1a344d">
    <text x="85" y="76">阅览室</text><text x="260" y="56">大厅</text>
    <text x="435" y="76">借阅处</text><text x="320" y="158" fill="#0067ac">入口</text>
  </g>
</svg>`;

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
