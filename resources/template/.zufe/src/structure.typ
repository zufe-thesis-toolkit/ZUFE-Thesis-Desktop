// 内容块只声明用途，页面顺序交给模板；文件名不参与判断。
#let flat(body) = {
  if body.func() == [].func() { body.children.map(flat).flatten() }
  else if body.func() == metadata and type(body.value) == dictionary and "zufe-editor-block" in body.value {
    let item = body.value
    let children = flat(item.body)
    // A paragraph inserted by Enter is a real line, including in the PDF.
    // Keep the semantic empty row when editor instrumentation is disabled.
    if children.len() == 0 { children = (metadata((zufe-editor-empty: item.zufe-editor-block)),) }
    if sys.inputs.at("desktop-map", default: "false") == "true" {
      ((metadata((zufe-editor: item.zufe-editor-block, role: "start")),) + children +
        (metadata((zufe-editor: item.zufe-editor-block, role: "end")),))
    } else { children }
  } else { (body,) }
}

#let part(kind, title: auto, body) = {
  assert(type(body) == content, message: "ZUFE: 内容块须使用 [...] 包住正文")
  assert(title == auto or type(title) in (str, content), message: "ZUFE: 内容块标题须为文字")
  metadata((zufe-part: kind, title: title, body: body))
}
#let abstract-cn(body) = part("abstract-cn", body)
#let abstract-en(body) = part("abstract-en", body)
#let thesis-conclusion = part.with("conclusion")
#let thesis-appendix(title: [], body) = part("appendix", title: title, body)
#let acknowledgements = part.with("acknowledgements")

#let is-part(node) = {
  node.func() == metadata and type(node.value) == dictionary and "zufe-part" in node.value
}

#let arrange(body) = {
  let result = (body: [], appendices: ())
  for node in flat(body) {
    if is-part(node) {
      let item = node.value
      assert(item.zufe-part in ("abstract-cn", "abstract-en", "conclusion", "appendix", "acknowledgements"),
        message: "ZUFE: 未知内容块类型")
      if item.zufe-part == "appendix" {
        result.appendices.push((title: item.title, body: item.body))
      } else {
        assert(not item.zufe-part in result,
          message: "ZUFE: 同类内容块只能出现一次：" + item.zufe-part)
        result.insert(item.zufe-part, item)
      }
    } else {
      result.body += node
    }
  }
  result
}

#let check-placement(node) = {
  assert(not is-part(node), message: "ZUFE: 内容块须放在文档或 include 文件的顶层，不能嵌套或放入排版容器")
  node
}
