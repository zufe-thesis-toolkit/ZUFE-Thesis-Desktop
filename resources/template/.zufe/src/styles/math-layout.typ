// 保留原生公式及编号，仅调整公式前后间距。
#let display-equation(it) = context {
  let expression = math.equation(block: false, numbering: none, math.display(it.body))
  let metrics(top, bottom) = {
    set par(leading: 0pt)
    text(top-edge: top, bottom-edge: bottom, expression)
  }
  // 用较大顶边测出基线下深度，再从总高度中求出上升高度。
  let descent = measure(metrics(1000pt, 0pt)).height - 1000pt
  let ascent = measure(metrics(0pt, 0pt)).height - descent
  let size-ratio = text.size / 12pt
  let baseline = 22.032pt * size-ratio
  let line-skip = 1pt / 1.00375 * size-ratio
  let gap(value) = if value < 0pt { line-skip } else { value }
  // 上游短公式后留白，加行间胶与宋体逻辑字高，扣除正文顶边。
  let next-ascent = 9.9375pt * size-ratio
  let below = (6.5pt * 1.53 / 1.00375 * size-ratio + gap(baseline - descent - next-ascent)
    + next-ascent - text.size)
  set block(above: 0pt, below: 0pt)
  block(width: 100%, above: baseline + gap(baseline - ascent), below: below, it)
}
