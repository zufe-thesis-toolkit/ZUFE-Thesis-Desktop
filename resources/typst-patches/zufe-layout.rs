//! Read-only desktop layout export from the document used for SVG/PDF export.
//! Frame traversal and span classification follow DBV Typst Editor's MIT
//! engine/map.rs (Copyright 2026 David Bueno Vallejo). Coordinates and glyph
//! advances are taken from Typst; no browser text measurements are involved.

use std::collections::HashMap;
use std::path::Path;

use serde_json::{Value, json};
use typst::World;
use typst::diag::{At, SourceResult};
use typst::engine::Sink;
use typst::foundations::Value as TypstValue;
use typst::introspection::{MetadataElem, Tag};
use typst::layout::{Abs, Frame, FrameItem, Point, Transform};
use typst::syntax::{Source, Span, SyntaxKind};
use typst::text::TextItem;
use typst_layout::PagedDocument;

#[derive(Clone)]
struct Origin {
    source: Source,
    start: usize,
    end: usize,
    kind: SyntaxKind,
}

struct Builder<'a> {
    world: &'a dyn World,
    origins: HashMap<Span, Option<Origin>>,
    fonts: Vec<Value>,
    font_ids: HashMap<String, usize>,
    blocks: Vec<String>,
    run: usize,
    anchors: Vec<Value>,
    source_stack: Vec<(Span, usize)>,
    fields: Vec<(String, usize)>,
}

impl Builder<'_> {
    fn source(&mut self, span: Span, within: usize, text: &str) -> Value {
        let origin = self.origins.entry(span).or_insert_with(|| {
            let source = self.world.source(span.id()?).ok()?;
            let node = source.find(span)?;
            let range = node.range();
            Some(Origin { source: source.clone(), start: range.start, end: range.end, kind: node.kind() })
        });
        let Some(origin) = origin else { return Value::Null };
        let exact = matches!(origin.kind, SyntaxKind::Text | SyntaxKind::MathText);
        let start = if exact { (origin.start + within).min(origin.end) } else { origin.start };
        let end = if exact {
            origin.source.text().get(start..origin.end).map(|rest| {
                start + rest.chars().take(text.chars().count()).map(char::len_utf8).sum::<usize>()
            }).unwrap_or(start)
        } else { origin.end };
        let utf16 = |at| origin.source.text().get(..at).map(|s| s.encode_utf16().count());
        json!({
            "file": origin.source.id().vpath().get_without_slash(),
            "start": start, "end": end,
            "startUtf16": utf16(start), "endUtf16": utf16(end),
            "kind": if exact { "text" } else { "token" },
            "spanStart": origin.start, "spanEnd": origin.end,
            "within": within, "syntaxKind": format!("{:?}", origin.kind),
        })
    }

    fn walk(&mut self, frame: &Frame, page: usize, transform: Transform, glyphs: &mut Vec<Value>) {
        for (position, item) in frame.items() {
            match item {
                FrameItem::Group(group) => {
                    let inner = transform.pre_concat(Transform::translate(position.x, position.y).pre_concat(group.transform));
                    self.walk(&group.frame, page, inner, glyphs);
                }
                FrameItem::Text(text) => self.text(text, *position, transform, glyphs),
                FrameItem::Tag(Tag::Start(content, _)) => {
                    let Some(metadata) = content.to_packed::<MetadataElem>() else { continue };
                    if let TypstValue::Dict(dict) = &metadata.value {
                        if let Ok(TypstValue::Str(name)) = dict.get("zufe-value") {
                            self.fields.push((name.to_string(), 0));
                            continue;
                        }
                        if dict.get("zufe-value-end").is_ok() { self.fields.pop(); continue; }
                        if let Ok(TypstValue::Content(source)) = dict.get("zufe-source") {
                            let offset = match dict.get("offset") { Ok(TypstValue::Int(n)) => *n as usize, _ => 0 };
                            self.source_stack.push((source.span(), offset));
                            continue;
                        }
                        if dict.get("zufe-source-end").is_ok() {
                            self.source_stack.pop();
                            continue;
                        }
                    }
                    let Ok(value) = serde_json::to_value(&metadata.value) else { continue };
                    let Some(id) = value.get("zufe-editor").and_then(Value::as_str) else { continue };
                    let point = position.transform(transform);
                    let mut anchor = value.clone();
                    anchor["page"] = json!(page);
                    anchor["x"] = json!(point.x.to_pt());
                    anchor["y"] = json!(point.y.to_pt());
                    self.anchors.push(anchor);
                    match value.get("role").and_then(Value::as_str) {
                        Some("start") => self.blocks.push(id.to_string()),
                        Some("end") => {
                            if let Some(index) = self.blocks.iter().rposition(|open| open == id) {
                                self.blocks.truncate(index);
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    }

    fn text(&mut self, text: &TextItem, position: Point, transform: Transform, output: &mut Vec<Value>) {
        let info = text.font.font().info();
        let font_key = format!("{}:{:?}:{}:{:?}", info.family, info.variant, text.font.font().index(), text.font.variations());
        let font = *self.font_ids.entry(font_key).or_insert_with(|| {
            let id = self.fonts.len();
            self.fonts.push(json!({ "id": id, "family": info.family,
                "style": info.variant.style, "weight": info.variant.weight,
                "stretch": info.variant.stretch, "index": text.font.font().index() }));
            id
        });
        let run = self.run;
        self.run += 1;
        let direction = if text.glyphs.iter().any(|g| g.y_advance.at(text.size) != Abs::zero()) {
            "ttb"
        } else if text.glyphs.first().zip(text.glyphs.last()).is_some_and(|(a,b)| a.range.start > b.range.start) {
            "rtl"
        } else { "ltr" };
        let ascent = text.font.metrics().ascender.at(text.size);
        let descent = text.font.metrics().descender.at(text.size);
        let mut cursor = Point::zero();
        for glyph in &text.glyphs {
            let range = glyph.range();
            let cluster = &text.text[range.clone()];
            let advance = Point::new(glyph.x_advance.at(text.size), -glyph.y_advance.at(text.size));
            let baseline = position + cursor;
            let origin = baseline + Point::new(glyph.x_offset.at(text.size), -glyph.y_offset.at(text.size));
            let start = baseline.transform(transform);
            let next = (baseline + advance).transform(transform);
            let origin = origin.transform(transform);
            let corners = [
                baseline + Point::new(Abs::zero(), -ascent),
                baseline + Point::new(advance.x, -ascent),
                baseline + Point::new(advance.x, -descent),
                baseline + Point::new(Abs::zero(), -descent),
            ].map(|p| p.transform(transform));
            let min_x = corners.iter().map(|p| p.x.to_pt()).fold(f64::INFINITY, f64::min);
            let min_y = corners.iter().map(|p| p.y.to_pt()).fold(f64::INFINITY, f64::min);
            let max_x = corners.iter().map(|p| p.x.to_pt()).fold(f64::NEG_INFINITY, f64::max);
            let max_y = corners.iter().map(|p| p.y.to_pt()).fold(f64::NEG_INFINITY, f64::max);
            let (span, within) = self.source_stack.last().copied()
                .map(|(span, offset)| (span, offset + range.start))
                .unwrap_or((glyph.span.0, usize::from(glyph.span.1)));
            let source = self.source(span, within, cluster);
            output.push(json!({
                "text": cluster, "glyphId": glyph.id, "run": run,
                "field": self.fields.last().map(|(id, offset)| json!({"id": id,
                    "from": offset + text.text[..range.start].encode_utf16().count(),
                    "to": offset + text.text[..range.end].encode_utf16().count()})),
                "itemText": text.text.as_str(), "itemStart": range.start, "itemEnd": range.end,
                "clusterStart": text.text[..range.start].encode_utf16().count(),
                "clusterEnd": text.text[..range.end].encode_utf16().count(),
                "blockId": self.blocks.last(), "font": font, "fontSize": text.size.to_pt(),
                "direction": direction, "x": min_x, "y": min_y,
                "width": max_x-min_x, "height": max_y-min_y,
                "baselineX": start.x.to_pt(), "baselineY": start.y.to_pt(),
                "originX": origin.x.to_pt(), "originY": origin.y.to_pt(),
                "advanceX": next.x.to_pt()-start.x.to_pt(), "advanceY": next.y.to_pt()-start.y.to_pt(),
                "quad": corners.map(|p| [p.x.to_pt(), p.y.to_pt()]), "source": source,
            }));
            cursor += advance;
        }
        if let Some((_, offset)) = self.fields.last_mut() { *offset += text.text.encode_utf16().count(); }
    }
}

pub fn export(document: &PagedDocument, world: &dyn World, path: &Path, query: Option<&str>) -> SourceResult<()> {
    let mut builder = Builder { world, origins: HashMap::new(), fonts: Vec::new(), font_ids: HashMap::new(), blocks: Vec::new(), run: 0, anchors: Vec::new(), source_stack: Vec::new(), fields: Vec::new() };
    let mut pages = Vec::new();
    for (index, page) in document.pages().iter().enumerate() {
        let mut glyphs = Vec::new();
        builder.walk(&page.frame, index + 1, Transform::identity(), &mut glyphs);
        pages.push(json!({ "number": index + 1, "width": page.frame.size().x.to_pt(), "height": page.frame.size().y.to_pt(), "glyphs": glyphs }));
    }
    let mut result = json!({"version": 1, "units": "pt", "pages": pages, "fonts": builder.fonts, "anchors": builder.anchors});
    if let Some(expression) = query {
        let value = crate::eval::evaluate_expression(expression, &mut Sink::new(), world, document.introspector().as_ref())?;
        result["introspection"] = serde_json::to_value(value).map_err(|e| e.to_string()).at(Span::detached())?;
    }
    let bytes = serde_json::to_vec(&result).map_err(|e| e.to_string()).at(Span::detached())?;
    std::fs::write(path, bytes).map_err(|e| format!("failed to write ZUFE layout ({e})")).at(Span::detached())?;
    Ok(())
}
