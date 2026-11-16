// Optional nonprinting hit regions for the template-owned fixed pages.
#let editor-field(name, x, y, width, height) = {
  if sys.inputs.at("desktop-map", default: "false") == "true" {
    place(top + left, dx: x, dy: y,
      metadata((zufe-editor: "field:" + name, role: "start")))
    place(top + left, dx: x + width, dy: y + height,
      metadata((zufe-editor: "field:" + name, role: "end")))
  }
}
