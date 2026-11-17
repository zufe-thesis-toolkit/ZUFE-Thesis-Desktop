#import "../styles/fonts.typ": fonts
#import "../styles/paragraph.typ": cjk-paragraph
#import "../editor-mapping.typ": editor-field, editor-value

// 固定页面坐标以 PDF 点为单位，定位文字基线。
#let at-baseline(y, body, x: 25mm, width: 160mm) = place(top + left, dx: x, dy: y,
  block(width: width)[#set text(top-edge: 0pt, bottom-edge: 0pt); #body])

#let bachelor-cover(config) = context {
  let logo = if config.anonymous { "../../assets/school/bachelor/anonyLogo.png" } else { "../../assets/school/bachelor/schoolLogo.png" }
  // 匿名校徽宽高比不同，后续封面字段随正常文档流下移。
  let logo-width = 141.7326pt
  let logo-top = if config.anonymous { 55.4746pt } else { 55.471pt }
  let logo-shift = measure(image(logo, width: logo-width)).height - measure(image("../../assets/school/bachelor/schoolLogo.png", width: logo-width)).height + logo-top - 55.471pt
  let first-name = if config.anonymous { "匿名" } else { config.author }
  let first-row-height = measure(text(font: fonts.song, size: 16pt,
    top-edge: "bounds", bottom-edge: 0pt, "学生姓名：" + first-name)).height
  let fields-shift = first-row-height - 13.1875pt
  let cover-baseline(y, body, ..args) = at-baseline(y + logo-shift, body, ..args)
  page(margin: 0pt, header: none, footer: none, background: none, foreground: none, numbering: none)[
  #set par(first-line-indent: 0pt, leading: 12pt)
  #let practice-offset = if config.report-style == 0 { 0pt } else { .6718pt }
  #place(top + left, dx: 354.331pt, dy: logo-top, image(logo, width: logo-width))
  #if config.report-style == 0 {
    for (i, letter) in "本科生毕业论文（设计）".clusters().enumerate() {
      let offsets = (0pt, 40.17pt, 80.34pt, 120.51pt, 160.68pt, 200.85pt, 241.02pt, 270.14pt, 296.14pt, 325.26pt, 351.26pt)
      // 补回行首左括号被压缩的半字宽。
      let opening-inset = if letter == "（" { 13pt } else { 0pt }
      cover-baseline(247.212pt, text(font: fonts.song, size: 26pt, weight: "bold", letter), x: 105.748pt + offsets.at(i) + opening-inset, width: 26pt)
    }
  } else {
    cover-baseline(247.212pt, align(center, text(font: fonts.song, size: 26pt, weight: "bold", tracking: .12em)[本#h(5mm)科#h(5mm)生#h(5mm)专#h(5mm)业#h(5mm)实#h(5mm)践#h(5mm)报#h(5mm)告]))
  }
  #if config.report-style != 0 {
    for (i, letter) in ("（专业实践" + str(config.report-style) + "）").clusters().enumerate() {
      let offsets = (0pt, 26pt, 55.12pt, 84.24pt, 113.36pt, 145.86pt, 158.86pt)
      let opening-inset = if letter == "（" { 13pt } else { 0pt }
      cover-baseline(287.773pt, text(font: fonts.song, size: 26pt, weight: "bold", letter), x: 194.595pt + offsets.at(i) + opening-inset, width: 26pt)
    }
  }
  #cover-baseline(336.668pt + practice-offset, align(center)[
    #set text(font: fonts.hei, size: 17.9328pt)
    #text(font: fonts.hei)[题目：]#editor-value("title", config.title)
    #if config.subtitle-enabled {
      parbreak(); v(27.095pt); text(font: fonts.kai, size: 15.9402pt)[—–#editor-value("subtitle", config.subtitle)]
    }
  ])
  #editor-field("title", 25mm, 314.668pt + practice-offset + logo-shift, 160mm, 38pt)
  #if config.subtitle-enabled {
    editor-field("subtitle", 25mm, 363pt + practice-offset + logo-shift, 160mm, 32pt)
  }
  #for (i, pair) in (
    ([学生姓名：], config.author), ([学#h(11mm)号：], config.student-id),
    ([指导教师：], config.supervisor), ([所在学院：], config.department),
    ([专业名称：], config.major), ([班#h(11mm)级：], config.class),
  ).enumerate() {
    let y = 490.685pt + practice-offset + fields-shift + i * 34.56pt
    cover-baseline(y, text(font: fonts.song, size: 16pt, pair.first()), x: 52mm, width: 30mm)
    let value-x = if i in (1, 5) { 230.583pt } else { 231.402pt }
    cover-baseline(y, align(center, text(font: fonts.song, size: 16pt, editor-value(("author", "student-id", "supervisor", "department", "major", "class").at(i), if config.anonymous { "匿名" } else { pair.last() }))), x: value-x, width: 78mm)
    editor-field(("author", "student-id", "supervisor", "department", "major", "class").at(i),
      value-x, y + logo-shift - 20pt, 78mm, 30pt)
    place(top + left, dx: value-x, dy: y + logo-shift + 10.46pt, line(length: 78mm, stroke: .9963pt))
  }
  #cover-baseline(751.845pt + practice-offset + fields-shift, align(center, text(font: fonts.hei, size: 14pt, editor-value("date", config.date-cn))))
  #editor-field("date", 25mm, 731.845pt + practice-offset + fields-shift + logo-shift, 160mm, 30pt)
  ]
}

#let bachelor-statement(config) = page(margin: 0pt, header: none, footer: none, background: none, foreground: none, numbering: none)[
  #at-baseline(145.776pt, align(center, text(font: fonts.hei, size: 22pt)[声明及论文使用的授权]))
  #for (y, paragraph) in (
    (217.253pt, "本人郑重声明所呈交的论文是我个人在导师的指导下独立完成的。除了文中特别加以标注和致谢的地方外，论文中不包含其他人已经发表或撰写的研究成果。"),
    (510.182pt, "本人同意" + config.school + "有关保留使用学位论文的规定，即：学校有权保留送交论文的复印件，允许论文被查阅和借阅；学校可以上网公布全部内容，可以采用影印、缩印或其他复制手段保存论文。"),
  ) {
    at-baseline(y, [
      #set text(font: fonts.song, size: 15pt)
      #cjk-paragraph(paragraph)
    ])
  }
  #for y in (353.665pt, 646.593pt) {
    at-baseline(y, text(size: 15pt)[论文作者签名：], x: 116.5pt, width: 160pt)
    at-baseline(y, text(size: 15pt)[年#h(8mm)月#h(8mm)日], x: 434.1pt, width: 100pt)
  }
]
