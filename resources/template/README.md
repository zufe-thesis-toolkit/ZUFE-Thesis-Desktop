# Pinned ZUFE template resources

Source: [ZUFE-Thesis-Typst](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst),
commit `019b424a0509662f3e12fa2205864b195fb84d52`, version 1.0.1.
The source inventory and original SHA-256 hashes are in `source-lock.json`.
No fonts or generated documents are included.

The original `lib.typ` interface and `thesis-table` remain intact. The Desktop
adapter adds `.zufe/desktop.typ` with these functions:

```typst
#import ".zufe/desktop.typ": desktop-block, desktop-table

#desktop-block("stable-block-id")[A paragraph.]

#figure(
  desktop-table(columns: (1fr, 1fr), header-rows: 1, cells: (
    (x: 0, y: 0, colspan: 2, body: [Header]),
    (x: 0, y: 1, body: [A]),
    (x: 1, y: 1, body: [B]),
  )),
  kind: table,
  caption: [Table caption],
) <tbl:stable-id>
```

Cell coordinates are zero-based. `rowspan` and `colspan` default to one. A merge
must be rectangular, cannot overlap another cell, and cannot cross the
header/body boundary. Header rows repeat across pages through native Typst
`table.header`. Table styling is controlled here, not by pasted HTML borders.

`desktop-block` adds no layout container. Without `desktop-map=true`, its body
is passed directly into the original template flow. With that input, the
template exposes nonprinting `metadata` with values
`(zufe-editor: id, role: "start" | "end")`. The prose renderer removes these
markers before tokenizing paragraphs, so mapping cannot force the fallback
paragraph renderer. Obtain coordinates with:

```typst
query(metadata)
  .filter(it => type(it.value) == dictionary and "zufe-editor" in it.value)
  .map(it => (..it.value, position: it.location().position()))
```

These are flow boundary anchors, not character rectangles. A start marker can
include a `target` label; use the labelled object's location rather than the
marker's location when present, because a heading can move to the next page.
Fixed cover fields use the same start/end protocol with IDs `field:title`,
`field:author`, and the corresponding template field names. Their pair defines
the editable rectangle. Exact caret placement through the template's custom text
shaping still requires a glyph/range map; do not treat boundary anchors as that
map.

Run `node scripts/verify-template.mjs` from the repository root. Set `TYPST_BIN`
to the patched compiler and `ZUFE_FONT_PATH` to the approved local font directory
for the target runtime. This checks render invariance with mapping on/off,
merged-table validation, and all five formats in named/anonymous modes.

## Attribution

The template's original code is Apache-2.0 (`LICENSE`). Fixed page text, layouts,
and school assets retain the original ZUFE-Thesis MIT notice (`LICENSE-MIT`).
The CSL file retains its embedded authorship and CC BY-SA 3.0 notice.
Desktop changes are maintained in this repository; the upstream template
checkout is not modified.
