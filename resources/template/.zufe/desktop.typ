// Desktop adapter. The ordinary template API remains available from lib.typ.
// These wrappers carry editor identities without introducing layout containers.
#import "src/styles/components.typ": thesis-table
#let desktop-block(id, body) = {
  assert(type(id) == str and id != "", message: "Desktop: block ID is required")
  metadata((zufe-editor-block: id, body: body))
}

// Explicit coordinates preserve a ProseMirror table's merged-cell grid.
// Header/body crossing merges are rejected rather than silently flattened.
#let desktop-table(columns: 1, header-rows: 1, cells: ()) = {
  let count = if type(columns) == int { columns } else { columns.len() }
  assert(count > 0 and header-rows >= 0, message: "Desktop: invalid table dimensions")
  let occupied = (:)
  let normalized = ()
  for cell in cells {
    let x = cell.at("x", default: 0)
    let y = cell.at("y", default: 0)
    let colspan = cell.at("colspan", default: 1)
    let rowspan = cell.at("rowspan", default: 1)
    assert(x >= 0 and y >= 0 and colspan > 0 and rowspan > 0 and x + colspan <= count,
      message: "Desktop: invalid merged cell")
    assert(not (y < header-rows and y + rowspan > header-rows),
      message: "Desktop: cells cannot merge across header and body")
    for row in range(y, y + rowspan) {
      for col in range(x, x + colspan) {
        let key = str(col) + ":" + str(row)
        assert(not key in occupied, message: "Desktop: overlapping merged cells")
        occupied.insert(key, true)
      }
    }
    normalized.push((x: x, y: y, colspan: colspan, rowspan: rowspan,
      body: cell.body, align: cell.at("align", default: left)))
  }
  let row-count = calc.max(0, ..normalized.map(c => c.y + c.rowspan))
  assert(row-count > 0 and header-rows <= row-count, message: "Desktop: table must contain cells")
  for y in range(row-count) {
    for x in range(count) {
      assert(str(x) + ":" + str(y) in occupied, message: "Desktop: table grid has a missing cell")
    }
  }
  // Preserve the exact upstream output for its existing one-header grid case.
  if header-rows == 1 and normalized.all(c => c.colspan == 1 and c.rowspan == 1 and c.align == left) {
    return thesis-table(columns: columns,
      ..normalized.sorted(key: c => c.y * count + c.x).map(c => c.body))
  }
  let make-cell(cell) = table.cell(
    x: cell.x, y: cell.y, colspan: cell.colspan, rowspan: cell.rowspan,
    align: cell.align,
    inset: (
      left: if cell.x == 0 { 0pt } else { 5.9776pt },
      right: if cell.x + cell.colspan == count { 0pt } else { 5.9776pt },
      top: if cell.y == 0 and header-rows > 0 { 6.572pt }
        else if cell.y == header-rows { 6.391pt } else { 4.2pt },
      bottom: if cell.y + cell.rowspan == header-rows { 8.039pt }
        else if cell.y + cell.rowspan == row-count { 8.219pt } else { 4.2pt },
    ),
    cell.body,
  )
  import "src/styles/fonts.typ": fonts
  set text(font: fonts.song, size: 10.5pt)
  set par(first-line-indent: 0pt, leading: 8.4pt)
  show table: it => context pad(y: -1pt, block(above: 0pt, below: 0pt,
    width: measure(it).width, clip: true, inset: (y: 1pt), it))
  table(columns: columns, stroke: none, inset: 0pt,
    table.hline(y: 0, stroke: .96pt),
    if header-rows > 0 {
      table.header(..normalized.filter(c => c.y < header-rows).map(make-cell))
    },
    if header-rows > 0 { table.hline(y: header-rows, stroke: .6pt) },
    ..normalized.filter(c => c.y >= header-rows).map(make-cell),
    table.hline(y: row-count, stroke: .96pt),
  )
}
