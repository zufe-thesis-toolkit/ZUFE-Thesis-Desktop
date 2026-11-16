#import "config.typ": configure
#import "styles/body.typ": body-style, section-kind, appendix-number, reset-objects
#import "pages/bachelor.typ": bachelor-cover, bachelor-statement
#import "pages/graduate.typ": graduate-cover, graduate-statement, title-pages, backcover
#import "pages/frontmatter.typ": abstracts, contents-page
#import "styles/components.typ": code-listing
#import "styles/citations.typ": citations
#import "styles/fonts.typ": fonts
#import "styles/prose.typ": typeset-prose
#import "structure.typ": arrange, check-placement, flat

// 兼容通过 appendices 参数传入的一级标题分段。
#let appendix-sections(body) = {
  let sections = ()
  let current = none
  for node in flat(body) {
    let fields = node.fields()
    let level = fields.at("level", default: auto)
    if level == auto { level = fields.at("depth", default: 1) + fields.at("offset", default: 0) }
    if node.func() == heading and level == 1 {
      if current != none { sections.push(current) }
      current = (title: node.body, body: [])
    } else if current != none {
      current.insert("body", current.body + node)
    } else {
      assert(node.func() in ([ ].func(), parbreak), message: "ZUFE: 附录内容应以 = 标题开始")
    }
  }
  if current != none { sections.push(current) }
  sections
}

// 章标题字间距为 15.984 pt，目录项另用一字宽。
#let special-title(first, last) = context {
  if text.size == 16pt { box(width: 3em)[#set align(left); #first#h(15.984pt)#last] }
  else { [#first#h(1em)#last] }
}

#let thesis(
  info: (:), abstract-cn: none, abstract-en: none, conclusion: none,
  conclusion-title: special-title("结", "论"), references: none, appendices: (),
  acknowledgements: none, acknowledgements-title: special-title("致", "谢"), body,
) = {
  let config = configure(info)
  let parts = arrange(body)
  let body = parts.body
  let supplied = (abstract-cn: abstract-cn, abstract-en: abstract-en,
    conclusion: conclusion, acknowledgements: acknowledgements)
  for (kind, value) in supplied {
    if kind in parts {
      assert(value == none, message: "ZUFE: 同一部分不能同时通过参数和内容块提供：" + kind)
      supplied.insert(kind, parts.at(kind).body)
    }
  }
  let abstract-cn = supplied.abstract-cn
  let abstract-en = supplied.abstract-en
  let conclusion = supplied.conclusion
  let acknowledgements = supplied.acknowledgements
  if "conclusion" in parts and parts.conclusion.title != auto { conclusion-title = parts.conclusion.title }
  if "acknowledgements" in parts and parts.acknowledgements.title != auto {
    acknowledgements-title = parts.acknowledgements.title
  }
  let appendices = if type(appendices) == content { appendix-sections(appendices) } else { appendices }
  assert(type(appendices) == array, message: "ZUFE: appendices must be an array of (title, body) dictionaries")
  if parts.appendices.len() > 0 {
    assert(appendices.len() == 0, message: "ZUFE: 附录不能同时通过参数和内容块提供")
    appendices = parts.appendices
  }
  for appendix in appendices {
    assert(type(appendix) == dictionary and "title" in appendix and "body" in appendix,
      message: "ZUFE: each appendix needs title and body")
  }
  set document(title: config.title, author: if config.anonymous { () } else { config.author },
    keywords: if config.provenance { ("ZUFE-Thesis-Typst", "ZUFE", "浙江财经大学学位论文") } else { () }, date: none)
  show: body-style.with(config)
  show: citations
  show metadata: check-placement
  show raw.where(block: true): it => code-listing(it.text, lang: it.lang)
  if config.degree == "bachelor" { bachelor-cover(config) } else { graduate-cover(config) }
  if config.include-statement {
    if config.degree == "bachelor" { bachelor-statement(config) } else { graduate-statement(config) }
  }
  if config.degree != "bachelor" { title-pages(config) }
  set page(numbering: "I")
  if abstract-cn != none or abstract-en != none { abstracts(config, abstract-cn, abstract-en) }
  else { counter(page).update(1) }
  contents-page()
  set page(numbering: "1")
  counter(page).update(1)
  section-kind.update("main")
  typeset-prose(body)
  if conclusion != none {
    section-kind.update("special")
    heading(level: 1, numbering: none, conclusion-title)
    counter(heading).update((0,))
    {
      set heading(numbering: (..ns) => ns.pos().slice(1).map(str).join(". "))
      typeset-prose(conclusion)
    }
  }
  if references != none {
    heading(level: 1, numbering: none)[参考文献]
    {
      set par(first-line-indent: (amount: 2em, all: true), hanging-indent: 0pt)
      set bibliography(style: "styles/gb7714-2015-numeric.csl", title: none)
      // 字段间标点单独成形，避免跨字段字偶距。
      show regex("[.,;: ]"): it => [#h(0pt)#it#h(0pt)]
      show link: set text(kerning: false)
      // 参考文献编号后额外留 0.5 mm。
      show regex("\\[[0-9]+\\]"): it => [#it#h(.5mm)]
      // 文献类型标记中的斜线使用等宽字体。
      show regex("\\[[A-Z]+/[A-Z]+\\]"): it => {
        let parts = it.text.split("/")
        [#parts.first()#text(font: fonts.mono, "/")#parts.last()]
      }
      move(dy: -1.559pt, pad(left: 27pt, bibliography(references)))
    }
  }
  for (i, appendix) in appendices.enumerate() {
    section-kind.update("appendix")
    appendix-number.update(i + 1)
    counter(heading).update((0,))
    reset-objects()
    heading(level: 1, numbering: none)[附录#numbering("A", i + 1)#h(1em)#appendix.title]
    {
      counter(heading).update((i + 1,))
      set heading(numbering: "A.1.1")
      typeset-prose(appendix.body)
    }
  }
  if config.include-acknowledgements and acknowledgements != none {
    section-kind.update("special")
    heading(level: 1, numbering: none, acknowledgements-title)
    counter(heading).update((0,))
    {
      set heading(numbering: (..ns) => ns.pos().slice(1).map(str).join(". "))
      typeset-prose(acknowledgements)
    }
  }
  if config.include-backcover { backcover(config) }
}
