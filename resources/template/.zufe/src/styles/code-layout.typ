// 保留固定字格及禁连字间距，文字仍可选择。

#let code-columns(letter) = if letter.match(regex("[\\p{Han}\\p{Hiragana}\\p{Katakana}\\p{Hangul}，。；：（）]")) == none { 1 } else { 2 }

#let token-positions(value, source: "", column: 0, color: none) = {
  let letters = value.clusters()
  let columns = letters.map(code-columns).sum()
  let no-ligatures = "`<>,\u{27}-"
  let cursor = 0
  let offset = 0
  for (i, letter) in source.clusters().enumerate() {
    if cursor >= column { offset = i; break }
    cursor += if letter == "\t" { 8 - calc.rem(cursor, 8) } else { code-columns(letter) }
  }
  let previous = if offset == 0 { "" } else { source.clusters().at(offset - 1, default: "") }
  let following = source.clusters().at(offset + letters.len(), default: "")
  let word-end = value.match(regex("[a-zA-Z_0-9]$")) != none
  let transferred-before = (color == rgb(0, 0, 0) and previous.match(regex("[a-zA-Z_0-9]$")) != none
    and no-ligatures.contains(letters.first()))
  let transferred-after = (following != "" and following != "\u{27}" and color == rgb(0, 0, 0)
    and word-end and no-ligatures.contains(following))
  let extra = letters.filter(c => no-ligatures.contains(c)).len() - int(transferred-before) + int(transferred-after)
  let scale = 1.00375 * 65536
  let tex-size = calc.floor(text.size / 1pt * scale)
  let cell = calc.floor(tex-size / 2) / scale * 1pt
  let advance(letter) = calc.round(measure(text(letter)).width / 1pt * scale) / scale * 1pt
  let gap = (columns * cell - letters.map(advance).sum()) / (letters.len() + 1 + extra)
  let positions = ()
  let x = gap
  for (index, letter) in letters.enumerate() {
    if no-ligatures.contains(letter) and not (index == 0 and transferred-before) { x += gap }
    positions.push(x)
    x += advance(letter) + gap
  }
  positions
}

#let code-glyphs(value, positions, width, reset: false, extra-space: false, source: "") = context {
  let location = here()
  let origin = location.position()
  let size = text.size
  let record = (kind: "zufe-code-glyphs", value: value, positions: positions,
    width: width, color: rgb(text.fill), extra-space: extra-space, source: source, x: origin.x, y: origin.y + if reset { size } else { 0pt }, page: location.page(), reset: reset)
  metadata(record)
  let preceding = if reset { () } else {
    query(selector(metadata).before(location, inclusive: false)).map(m => m.value).filter(m =>
      type(m) == dictionary and m.at("kind", default: none) == "zufe-code-glyphs")
  }
  let start = preceding.enumerate().filter(((i, r)) => r.reset or r.page != record.page or calc.abs(r.y - record.y) > .1pt).map(((i, r)) => i).last(default: 0)
  let history = preceding.slice(start).filter(r => r.page == record.page and calc.abs(r.y - record.y) <= .1pt) + (record,)
  let scale = 1.00375 * 65536
  let tex-size = calc.floor(size / 1pt * scale)
  let first = history.first().x + history.first().positions.first()
  let written = calc.round(first / 1pt * 1000) / 1000 * 1pt
  let device = calc.round(written / 1pt * scale)
  let inline = ()
  let drawn = 0pt
  let body-origin = history.first().x + if history.first().reset { 14.687pt + history.first().width - 4.725pt } else { 0pt }
  let cell = calc.floor(tex-size / 2) / scale * 1pt
  let space = calc.floor(.525 * tex-size) / scale * 1pt
  let extras = 0
  let color = none
  for (index, run) in history.enumerate() {
    if run.extra-space { extras += 1 }
    let col = calc.round((run.x - body-origin - extras * 4.725pt) / 4.5pt)
    let run-x = if run.reset { run.x } else { body-origin + col * cell + extras * space }
    let positions = if run.source == "" { run.positions } else {
      token-positions(run.value, source: run.source, column: col, color: run.color)
    }
    if color != run.color or run.color != rgb(0, 0, 0) {
      written = calc.round((run-x + positions.first()) / 1pt * 1000) / 1000 * 1pt
      device = calc.round(written / 1pt * scale)
      color = run.color
    }
    for (letter, x) in run.value.clusters().zip(positions) {
      let target = calc.round((run-x + x) / 1pt * scale)
      // 大于三个字宽的跳转按独立文字定位，避免沿用行号的舍入误差。
      if calc.abs(target - device) > 3 * tex-size {
        written = calc.round((run-x + x) / 1pt * 1000) / 1000 * 1pt
        device = calc.round(written / 1pt * scale)
      }
      let delta = (target - device) / tex-size * 1000
      let kern = if delta < 0 { calc.ceil(delta) } else { calc.floor(delta) }
      device += if kern < 0 { calc.ceil(kern * tex-size / 1000) } else { calc.floor(kern * tex-size / 1000) }
      written += kern * size / 1000
      let glyph-width = measure(text(kerning: false, letter)).width
      if index == history.len() - 1 {
        inline.push(h(written - origin.x - drawn))
        inline.push(box(width: glyph-width, height: size, text(top-edge: size, bottom-edge: 0pt, letter)))
        drawn = written - origin.x + glyph-width
      }
      device += calc.floor(glyph-width / size * tex-size)
      written += calc.round(glyph-width / size * 1000) * size / 1000
    }
  }
  box(width: width, height: size, box(width: width + size, height: size, par(first-line-indent: 0pt, inline.join())))
}

#let code-token(token, source: "") = context {
  let width = token.text.clusters().map(code-columns).sum() * 4.5pt
  let positions = token-positions(token.text)
  let teal = text.fill == rgb("008080")
  if teal {
    set text(fill: rgb(0%, 50%, 50%))
    h(4.725pt)
    code-glyphs(token.text, positions, width, extra-space: true, source: source)
  } else { code-glyphs(token.text, positions, width, source: source) }
}
