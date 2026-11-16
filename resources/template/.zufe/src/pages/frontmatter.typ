#import "../styles/fonts.typ": fonts, shaped-latin-line
#import "../styles/prose.typ": typeset-prose
#import "../styles/spacing.typ": english-spacing, colon-space
#import "../editor-mapping.typ": editor-value

// A blank keyword value still has a real baseline and an input target. The
// fixed label remains template content; it is never part of the editable value.
#let keyword-caret(name) = context {
  let ascent = measure(text(top-edge: "ascender", bottom-edge: 0pt, "国")).height
  let height = measure(text(top-edge: "ascender", bottom-edge: "descender", "国")).height
  box(width: 0pt, height: 0pt, place(top + left, dy: -ascent,
    if sys.inputs.at("desktop-map", default: "false") == "true" {
      metadata((zufe-editor: "field:" + name, role: "caret", height: height / 1pt, baselineOffset: ascent / 1pt,
        fontSize: text.size / 1pt, fontFamily: text.font.last()))
    } else { [] }))
}

#let outline-anchor(title) = {
  show heading: it => []
  heading(level: 1, numbering: none, outlined: true, title)
}

#let title-text(value) = context {
  if value.trim() == "" { return [] }
  if measure(text(value)).width <= 160mm {
    box(width: measure(text(value)).width, height: text.size)[
      #place(top + left, dy: text.size, shaped-latin-line(value))
    ]
  } else { value }
}

#let abstract-title(title, subtitle, english: false, graduate: false, practice: false) = {
  set align(center)
  set par(first-line-indent: 0pt, leading: 8pt)
  set text(font: if english { fonts.song } else { fonts.hei }, size: 16pt, weight: if english { "bold" } else { "regular" })
  set text(kerning: english)
  show " ": it => text(kerning: false, it)
  block(above: 0pt, below: 0pt, move(dx: -2pt, if english { title-text(title) } else { title }))
  if subtitle != none {
    v(if english or graduate or practice { 11.8063pt } else { 16.6063pt })
    block(text(font: if english { fonts.song } else { fonts.kai }, size: 13.9477pt, weight: "regular", if english { title-text("—–" + subtitle) } else { [—–#subtitle] }))
  }
}

#let abstracts(config, chinese, english) = {
  set page(numbering: "I")
  counter(page).update(1)
  let practice = config.degree == "bachelor" and config.report-style != 0
  if chinese != none {
    v(if practice { 4.1234pt } else if config.degree == "bachelor" { 10.8784pt } else { 7.1984pt }, weak: false)
    abstract-title(config.abstract-title, if config.subtitle-enabled { config.subtitle } else { none }, graduate: config.degree != "bachelor", practice: practice)
    outline-anchor([摘#h(1em)要])
    v(if practice and config.subtitle-enabled { 52.295pt } else if config.degree == "bachelor" { 47.496pt } else { 52.295pt })
    {
      set text(font: fonts.kai)
      typeset-prose(chinese, font: fonts.kai,
        prefix: (value: "摘要：", font: fonts.hei, size: 11.9552pt, bold: true, mono: false))
      parbreak()
      v(12pt)
      editor-value("keywords-cn-label", text(font: fonts.hei, size: 11.9552pt, weight: "bold")[关键词：])
      let keywords = if config.keywords-cn.len() == 0 { "" } else { config.keywords-cn.join("；") }
      if keywords == "" { keyword-caret("keywords-cn") }
      editor-value("keywords-cn", keywords)
      parbreak()
    }
  }
  if english != none {
    if config.degree != "bachelor" { pagebreak(); v(5.5784pt, weak: false) }
    else if chinese != none { v(44.759pt) }
    else { v(10.9pt, weak: false) }
    abstract-title(config.title-en, if config.subtitle-enabled { config.subtitle-en } else { none }, english: true)
    outline-anchor([Abstract])
    v(48.336pt)
    {
      set text(lang: "en")

      typeset-prose(english, english: true, prefix: (value: "Abstract:", font: fonts.song, size: 11.9552pt, bold: true, mono: false))
      parbreak()
      typeset-prose(text(config.keywords-en.join("; ")), english: true, field: "keywords-en", prefix: (value: "Key words:", font: fonts.song, size: 11.9552pt, bold: true, mono: false, field: "keywords-en-label"))
      parbreak()
    }
  }
  pagebreak()
}

#let contents-page() = {
  v(28.2344pt, weak: false)
  block(width: 100%, below: 27.3194pt)[
    #set align(center)
    #set text(font: fonts.hei, size: 15.9402pt)
    #set par(first-line-indent: 0pt)
    #move(dx: 2pt)[目#h(15.9243pt)录]
  ]
  context {
    set par(first-line-indent: 0pt, leading: 7.44pt)
    for entry in query(heading.where(outlined: true)).filter(h => h.level <= 3) {
      let location = entry.location()
      let prefix = if entry.numbering != none {
        numbering(entry.numbering, ..counter(heading).at(location)) + h(if entry.level == 1 { 1.3em } else { 1em })
      } else { [] }
      block(above: 0pt, below: 7.44pt, width: 100%)[
        #layout(size => {
          let indent = (entry.level - 1) * 12pt
          let name = [#prefix#entry.body]
          let available = size.width - indent
          let name-width = calc.min(measure(name).width, available - 27.6pt)
          // 目录引导点按 3 pt 网格对齐，页码预留 1.55 em。
          let first-dot = (calc.floor((indent + name-width + 6pt) / 3pt) + 1) * 3pt - indent
          let last-dot = (calc.floor((size.width - 18.6pt) / 3pt) - 1) * 3pt - indent
          let count = calc.max(0, calc.round((last-dot - first-dot) / 3pt) + 1)
          pad(left: indent, grid(columns: (name-width, 1fr, 18.6pt), column-gutter: 0pt,
            align: (left + bottom, left + bottom, right + bottom),
            link(location, name),
            [#h(first-dot - name-width)#box(width: count * 3pt, repeat(justify: false)[.])],
            link(location, numbering(location.page-numbering(), ..counter(page).at(location))),
          ))
        })
      ]
    }
  }
  pagebreak()
}
