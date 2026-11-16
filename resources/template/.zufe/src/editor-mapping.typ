// Optional nonprinting hit regions for the template-owned fixed pages.
#let editor-field(name, x, y, width, height) = {
  if sys.inputs.at("desktop-map", default: "false") == "true" {
    place(top + left, dx: x, dy: y,
      metadata((zufe-editor: "field:" + name, role: "start")))
    place(top + left, dx: x + width, dy: y + height,
      metadata((zufe-editor: "field:" + name, role: "end")))
  }
}

// Preserve original text spans through the template's fixed CJK/Latin layout.
// Offsets are explicit UTF-8 byte offsets in the original content, not a search.
#let editor-source(source, offset, body) = {
  if source != none and sys.inputs.at("desktop-map", default: "false") == "true" {
    metadata((zufe-source: source, offset: offset))
    body
    metadata((zufe-source-end: true))
  } else { body }
}

// Identify the editable value, excluding fixed labels such as “题目：”.
#let editor-value(name, body) = {
  if sys.inputs.at("desktop-map", default: "false") == "true" {
    metadata((zufe-value: name))
    body
    metadata((zufe-value-end: true))
  } else { body }
}
