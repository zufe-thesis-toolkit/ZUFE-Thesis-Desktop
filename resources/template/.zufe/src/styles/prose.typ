// 普通正文统一字距；引用、脚注和行内数学保持原生对象。
#import "paragraph.typ": cjk-paragraph
#import "fonts.typ": fonts
#import "body.typ": number-at
#import "spacing.typ": english-spacing
#import "../structure.typ": flat
#import "../editor-mapping.typ": editor-value, editor-length

#let runs(nodes, bold: false, references: true) = {
  let result = ()
  // 相邻文献保持为一组，交由原生 CSL 处理编号和链接。
  let pending = ()
  let flush(pending) = {
    let flushed = ()
    let trailing = ()
    while pending.len() > 0 and pending.last().func() == [ ].func() {
      trailing.push(pending.pop())
    }
    if pending.len() > 0 {
      flushed.push((value: "", bold: false, mono: false, atomic: true, body: pending.join()))
    }
    if trailing.len() > 0 { flushed.push((value: " ", bold: false, mono: false)) }
    flushed
  }
  for node in nodes {
    if references and not bold and node.func() == ref and node.fields().at("form", default: "normal") == "normal" and query(node.target).len() == 0 {
      pending.push(node)
      continue
    }
    if pending.len() > 0 and node.func() == [ ].func() { pending.push(node); continue }
    result += flush(pending)
    pending = ()
    if references and not bold and node.func() == footnote {
      result.push((value: "", bold: false, mono: false, atomic: true, body: node))
      continue
    }
    if references and not bold and node.func() == math.equation and not node.block {
      let metrics(top, bottom) = {
        set par(leading: 0pt)
        text(top-edge: top, bottom-edge: bottom, node)
      }
      let descent = measure(metrics(1000pt, 0pt)).height - 1000pt
      let ascent = measure(metrics(0pt, 0pt)).height - descent
      // 高公式退回原生段落，以保留行高扩展。
      if ascent > text.size or descent > par.leading { return none }
      result.push((value: "", bold: false, mono: false, atomic: true, spaced: true, body: node))
      continue
    }

    if node.func() == [ ].func() { result.push((value: " ", bold: bold, mono: false)) }
    else if node.func() == text { result.push((value: node.text, bold: bold, mono: false, source: node, source-offset: 0)) }
    else if node.func() == strong and node.fields().at("delta", default: 300) == 300 {
      let nested = runs(flat(node.body), bold: true, references: references)
      if nested == none { return none }
      result += nested
    } else if node.func() == raw and not node.block and node.fields().at("lang", default: none) == none and not node.text.contains("\n") and node.text.match(regex("[^\\x00-\\x7F]")) == none {
      result.push((value: node.text, bold: bold, mono: true))
    } else if references and node.func() == ref and node.fields().at("form", default: "normal") == "normal" {
      if bold { return none }
      let targets = query(node.target)
      if targets.len() != 1 { return none }
      let target = targets.first()
      if target.func() not in (figure, math.equation, heading) { return none }
      let supplement = node.fields().at("supplement", default: auto)
      if supplement == auto { supplement = target.supplement }
      if type(supplement) == function { supplement = supplement(target) }
      if supplement != none {
        let label-runs = runs(flat(supplement))
        if label-runs == none { return none }
        result += label-runs
        result.push((value: " ", bold: false, mono: false))
      }
      let number = if target.func() == heading { numbering(target.numbering, ..counter(heading).at(target.location())) } else { number-at(target) }
      result.push((value: number, bold: false, mono: false, link: target.location(), nobreak-before: supplement != none))
    } else { return none }
  }
  result += flush(pending)
  result
}

#let typeset-prose(body, font: fonts.song, prefix: none, english: false, field: none) = context {
  let empty-row(id, with-prefix: false) = {
    let size = text.size
    let sample = if english { "M" } else { "国" }
    let ascent = measure(text(top-edge: "ascender", bottom-edge: 0pt, sample)).height
    let height = measure(text(top-edge: "ascender", bottom-edge: "descender", sample)).height
    let label = if with-prefix and prefix != none { prefix } else { none }
    let offset = if label == none { 0pt } else if english {
      measure(text(font: label.font, size: label.size, weight: if label.bold { "bold" } else { "regular" }, label.value)).width + size / 3
    } else { label.value.clusters().len() * label.size }
    par(first-line-indent: 0pt, box(width: 160mm, height: size, {
      if label != none {
        place(top + left, cjk-paragraph((label,), font: font, english: english, leading: 22.032pt, flow: true))
      }
      if sys.inputs.at("desktop-map", default: "false") == "true" {
        place(top + left, dx: 2 * size + offset, dy: size - ascent,
          metadata((zufe-editor: id, role: "caret", height: height / 1pt, fontSize: size / 1pt, baselineOffset: ascent / 1pt,
            fontFamily: if english { font.first() } else { font.last() })))
      }
    }))
  }
  // Unwrap editor content even when custom paragraph styles select the native
  // fallback below. A metadata wrapper must never swallow its body.
  // Empty editor sections must stay content: ().join() would become none.
  let body = flat(body).fold([], (content, node) => content + node)
  let prefix-content = if prefix == none { [] } else {
    editor-value(prefix.at("field", default: none), text(font: prefix.font, size: prefix.size, weight: if prefix.bold { "bold" } else { "regular" }, prefix.value))
  }
  // 自定义样式保留原生排版，不套用固定正文网格。
  if (text.font != font.map(lower) or text.size != 12pt
    or text.weight not in ("regular", 400) or text.style != "normal" or text.tracking != 0pt
    or par.leading != 10.032pt or raw.lang != none or strong.delta != 300) {
    return prefix-content + body
  }
  let result = ()
  let group = ()
  let first = true
  let finish(group, first) = {
    if group.len() == 0 {
      return if field != none { empty-row("field:" + field, with-prefix: first) } else { [] }
    }
    // Editor metadata must not enter runs(): it would select the fallback
    // paragraph renderer and change line breaking in an instrumented preview.
    let editor-marker(node) = (node.func() == metadata and type(node.value) == dictionary
      and "zufe-editor" in node.value)
    let starts = group.filter(node => editor-marker(node) and node.value.role == "start")
    let ends = group.filter(node => editor-marker(node) and node.value.role == "end")
    group = group.filter(node => not editor-marker(node))
    let empty = group.find(node => node.func() == metadata and type(node.value) == dictionary and "zufe-editor-empty" in node.value)
    if empty != none {
      return metadata("zufe-body-paragraph") + starts.join() + empty-row(empty.value.zufe-editor-empty, with-prefix: first) + ends.join()
    }
    if field != none and group.all(node => node.func() == text and node.text == "") {
      return empty-row("field:" + field, with-prefix: first)
    }
    if group.len() == 0 { return starts.join() + ends.join() }
    let located = group.find(node => node.func() in (heading, figure, math.equation) and node.has("label"))
    if located != none {
      starts = starts.map(node => metadata((..node.value, target: str(located.label))))
    }
    let structural = group.any(node => node.func() in (heading, figure, block)
      or (node.func() == math.equation and node.block))
    let marker = metadata(if structural { "zufe-body-block" } else { "zufe-body-paragraph" })
    let content = if field == none { group.join() } else { editor-value(field, group.join()) }
    let original = (if first { prefix-content + if english and prefix != none { [ ] } else { [] } } else { [] }) + content
    let pieces = runs(group, references: not english)
    if pieces != none {
      if field != none {
        let offset = 0
        let mapped = ()
        for piece in pieces {
          mapped.push((..piece, field: field, field-offset: offset))
          offset += editor-length(piece.value)
        }
        pieces = mapped
      }
      let plain = pieces.map(x => x.value).join()
      if (english or plain.match(regex("\\p{Han}")) != none) and plain.match(regex("[^\\p{Han}，。；：、\\x00-\\x7F]")) == none {
        return marker + starts.join() + cjk-paragraph((if first and prefix != none { (prefix,) + if english { ((value: " ", bold: false, mono: false),) } else { () } } else { () }) + pieces,
          font: font, english: english, leading: 22.032pt, flow: true, fallback: original) + ends.join()
      }
    }
    marker + starts.join() + (if english { english-spacing(original) } else { original }) + ends.join()
  }
  for child in flat(body) {
    if child.func() == parbreak {
      result.push(finish(group, first))
      if group.len() > 0 { first = false }
      result.push(child)
      group = ()
    }
    else { group.push(child) }
  }
  result.push(finish(group, first))
  result.join()
}
