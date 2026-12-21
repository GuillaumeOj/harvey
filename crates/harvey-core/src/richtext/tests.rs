//! Unit tests of the rich-text model: validation per type and limit, normalisation, plain text, Markdown, append.

use serde_json::{Value, json};

use super::{
    Block, BlockKind, InlineContent, MAX_BLOCKS, MAX_DEPTH, MAX_JSON_BYTES, MAX_STORED_JSON_BYTES,
    MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, RichText, RichTextError,
};
use crate::CoreError;

fn parse(v: &Value) -> Result<RichText, RichTextError> {
    RichText::from_json(&v.to_string())
}

fn key(v: &Value) -> &'static str {
    parse(v).expect_err("refused").key()
}

fn ok(v: &Value) -> RichText {
    parse(v).expect("accepted")
}

fn para(content: &Value) -> Value {
    json!([{ "type": "paragraph", "content": content }])
}

fn text(t: &str) -> Value {
    json!({ "type": "text", "text": t, "styles": {} })
}

fn block(ty: &str, props: &Value) -> Value {
    json!([{ "type": ty, "props": props, "content": [text("x")] }])
}

fn cell(content: &Value, props: &Value) -> Value {
    json!({ "type": "tableCell", "content": content, "props": props })
}

fn table(rows: &Value) -> Value {
    json!([{ "type": "table", "content": { "type": "tableContent", "rows": rows } }])
}

fn nested(depth: usize) -> Value {
    let mut v = json!([]);
    for _ in 0..depth {
        v = json!([{ "type": "bulletListItem", "content": [text("x")], "children": v }]);
    }
    v
}

#[test]
fn every_block_type_accepts_its_props() {
    let colours =
        json!({ "backgroundColor": "red", "textColor": "blue", "textAlignment": "justify" });
    for (ty, props) in [
        ("paragraph", colours.clone()),
        ("bulletListItem", colours.clone()),
        ("toggleListItem", colours.clone()),
        (
            "heading",
            json!({ "level": 3, "isToggleable": true, "textAlignment": "center" }),
        ),
        (
            "numberedListItem",
            json!({ "start": 4, "textColor": "gray" }),
        ),
        ("checkListItem", json!({ "checked": true })),
        (
            "quote",
            json!({ "backgroundColor": "pink", "textColor": "default" }),
        ),
        ("callout", json!({ "variant": "error" })),
        ("codeBlock", json!({ "language": "c++" })),
    ] {
        let doc = ok(&block(ty, &props));
        assert_eq!(doc.blocks()[0].kind.type_name(), ty);
        let canonical: Value = serde_json::from_str(&doc.to_json()).unwrap();
        for (k, v) in props.as_object().unwrap() {
            assert_eq!(&canonical[0]["props"][k], v, "{ty}.{k}");
        }
    }
    ok(&json!([{ "type": "divider", "props": {} }]));
    ok(&json!([{ "type": "divider" }]));
}

#[test]
fn missing_props_get_their_defaults() {
    let doc = ok(&json!([
        { "type": "heading" },
        { "type": "codeBlock" },
        { "type": "callout" },
        { "type": "numberedListItem" }
    ]));
    let v: Value = serde_json::from_str(&doc.to_json()).unwrap();
    assert_eq!(
        v[0]["props"],
        json!({ "backgroundColor": "default", "textColor": "default", "textAlignment": "left", "level": 1, "isToggleable": false })
    );
    assert_eq!(v[1]["props"], json!({ "language": "text" }));
    assert_eq!(v[2]["props"], json!({ "variant": "info" }));
    assert!(v[3]["props"].get("start").is_none());
    assert_eq!(v[0]["children"], json!([]));
    assert_eq!(v[0]["content"], json!([]));
}

#[test]
fn bad_props_are_refused() {
    let cases = [
        ("paragraph", json!({ "textColor": "teal" })),
        ("paragraph", json!({ "textColor": 3 })),
        ("paragraph", json!({ "textAlignment": "middle" })),
        ("paragraph", json!({ "level": 1 })),
        ("paragraph", json!({ "unknown": true })),
        ("quote", json!({ "textAlignment": "left" })),
        ("heading", json!({ "level": "1" })),
        ("heading", json!({ "isToggleable": "no" })),
        ("numberedListItem", json!({ "start": 0 })),
        ("numberedListItem", json!({ "start": 1.5 })),
        ("checkListItem", json!({ "checked": 1 })),
        ("callout", json!({ "variant": "danger" })),
        ("callout", json!({ "textColor": "red" })),
        ("codeBlock", json!({ "language": "Rust" })),
        ("codeBlock", json!({ "language": "" })),
        ("codeBlock", json!({ "language": "a".repeat(33) })),
        ("codeBlock", json!({ "language": "c sharp" })),
        ("table", json!({ "backgroundColor": "red" })),
        ("divider", json!({ "x": 1 })),
    ];
    for (ty, props) in cases {
        let doc = json!([{ "type": ty, "props": props }]);
        let doc = if ty == "table" {
            json!([{ "type": "table", "props": props, "content": { "rows": [] } }])
        } else {
            doc
        };
        assert_eq!(key(&doc), "rich_text.invalid_props", "{ty} {props}");
    }
    assert_eq!(
        key(&json!([{ "type": "paragraph", "props": [] }])),
        "rich_text.invalid_props"
    );
}

#[test]
fn heading_level_outside_one_to_three() {
    for level in [0, 4, 7, 300] {
        assert_eq!(
            key(&json!([{ "type": "heading", "props": { "level": level } }])),
            "rich_text.invalid_heading_level"
        );
    }
}

#[test]
fn shape_errors_are_invalid_json() {
    for raw in [
        "",
        "{",
        "{}",
        "null",
        "\"text\"",
        "[1]",
        "[[]]",
        r#"[{"id":"a"}]"#,
        r#"[{"type":1}]"#,
        r#"[{"type":"paragraph","extra":1}]"#,
        r#"[{"type":"paragraph","children":{}}]"#,
        r#"[{"type":"paragraph","content":{}}]"#,
        r#"[{"type":"paragraph","content":[1]}]"#,
        r#"[{"type":"paragraph","content":[{"text":"x"}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"text"}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"text","text":"x","bold":true}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"link","content":[]}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"link","href":"https://a.test","content":{}}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"link","href":"https://a.test","content":[{"text":"x"}]}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"mention","props":{},"x":1}]}]"#,
        r#"[{"type":"paragraph","content":[{"type":"date","props":{},"x":1}]}]"#,
        r#"[{"type":"divider","content":[]}]"#,
    ] {
        assert_eq!(
            RichText::from_json(raw).unwrap_err().key(),
            "rich_text.invalid_json",
            "{raw}"
        );
    }
}

#[test]
fn unsupported_blocks_and_inlines() {
    for ty in [
        "image",
        "video",
        "audio",
        "file",
        "pageBreak",
        "Paragraph",
        "",
    ] {
        assert_eq!(
            key(&json!([{ "type": ty }])),
            "rich_text.unsupported_block",
            "{ty}"
        );
    }
    for item in [
        json!({ "type": "image", "props": {} }),
        json!({ "type": "hashtag" }),
    ] {
        assert_eq!(key(&para(&json!([item]))), "rich_text.unsupported_inline");
    }
    let link_in_link = json!([{ "type": "link", "href": "https://a.test", "content": [{ "type": "link", "href": "https://b.test", "content": [] }] }]);
    assert_eq!(key(&para(&link_in_link)), "rich_text.unsupported_inline");
    let date = json!({ "type": "date", "props": { "date": "2027-01-01" } });
    assert_eq!(
        key(&json!([{ "type": "codeBlock", "content": [date] }])),
        "rich_text.unsupported_inline"
    );
}

#[test]
fn styles_are_checked_and_cleaned() {
    for styles in [
        json!({ "bold": "yes" }),
        json!({ "textColor": "teal" }),
        json!({ "fontSize": 12 }),
        json!([]),
    ] {
        let item = json!({ "type": "text", "text": "x", "styles": styles });
        assert_eq!(
            key(&para(&json!([item]))),
            "rich_text.invalid_props",
            "{styles}"
        );
    }
    let item = json!({ "type": "text", "text": "x", "styles": { "bold": false, "italic": true, "textColor": "default", "backgroundColor": "yellow" } });
    let v: Value = serde_json::from_str(&ok(&para(&json!([item]))).to_json()).unwrap();
    assert_eq!(
        v[0]["content"][0]["styles"],
        json!({ "italic": true, "backgroundColor": "yellow" })
    );
    let plain = json!({ "type": "text", "text": "x" });
    let v: Value = serde_json::from_str(&ok(&para(&json!([plain]))).to_json()).unwrap();
    assert_eq!(v[0]["content"][0]["styles"], json!({}));
}

#[test]
fn code_blocks_lose_their_styles_and_keep_newlines() {
    let item = json!({ "type": "text", "text": "a\r\nb\rc", "styles": { "bold": true } });
    let doc = ok(&json!([{ "type": "codeBlock", "content": [item, text("  d")] }]));
    let v: Value = serde_json::from_str(&doc.to_json()).unwrap();
    assert_eq!(
        v[0]["content"],
        json!([{ "type": "text", "text": "a\nb\nc  d", "styles": {} }])
    );
}

#[test]
fn mentions_are_checked() {
    let id = "0B7E5C1A-0000-7000-8000-000000000001";
    let mention = |props: Value| para(&json!([{ "type": "mention", "props": props }]));
    let good = ok(&mention(
        json!({ "entity": "person", "id": id, "label": "Camille\nFictive" }),
    ));
    let v: Value = serde_json::from_str(&good.to_json()).unwrap();
    assert_eq!(
        v[0]["content"][0]["props"],
        json!({ "entity": "person", "id": id.to_ascii_lowercase(), "label": "Camille Fictive" })
    );
    assert_eq!(good.text(), "@Camille Fictive");
    for props in [
        json!({ "entity": "user", "id": id, "label": "x" }),
        json!({ "entity": "person", "id": "not-a-uuid", "label": "x" }),
        json!({ "entity": "person", "id": "0b7e5c1a-0000-4000-8000-000000000001", "label": "x" }),
        json!({ "entity": "person", "id": "0b7e5c1a-0000-7000-8000-00000000000g", "label": "x" }),
        json!({ "entity": "person", "id": id, "label": "" }),
        json!({ "entity": "person", "id": id, "label": "\u{1}" }),
        json!({ "entity": "person", "id": id, "label": "é".repeat(201) }),
        json!({ "entity": "person", "id": id, "label": 3 }),
        json!({ "entity": "person", "id": id, "label": "x", "extra": 1 }),
        json!({ "entity": "person", "id": id }),
        json!([]),
    ] {
        assert_eq!(
            key(&mention(props.clone())),
            "rich_text.invalid_mention",
            "{props}"
        );
    }
    assert_eq!(
        key(&para(&json!([{ "type": "mention" }]))),
        "rich_text.invalid_mention"
    );
    ok(&mention(
        json!({ "entity": "matter", "id": id, "label": "é".repeat(200) }),
    ));
}

#[test]
fn dates_are_checked() {
    let date = |props: Value| para(&json!([{ "type": "date", "props": props }]));
    assert_eq!(
        ok(&date(json!({ "date": "2024-02-29" }))).text(),
        "29/02/2024"
    );
    for props in [
        json!({ "date": "2023-02-29" }),
        json!({ "date": "2027-13-01" }),
        json!({ "date": "27-01-01" }),
        json!({ "date": "2027-01-01T00:00" }),
        json!({ "date": 20_270_101 }),
        json!({ "date": "2027-01-01", "x": 1 }),
        json!({}),
    ] {
        assert_eq!(
            key(&date(props.clone())),
            "rich_text.invalid_date",
            "{props}"
        );
    }
}

#[test]
fn block_ids_are_checked_assigned_and_deduplicated() {
    for id in [
        json!(""),
        json!("a b"),
        json!("é"),
        json!("a".repeat(65)),
        json!(3),
    ] {
        assert_eq!(
            key(&json!([{ "id": id, "type": "paragraph" }])),
            "rich_text.invalid_block_id",
            "{id}"
        );
    }
    let doc = ok(&json!([
        { "id": "same", "type": "paragraph" },
        { "id": "same", "type": "paragraph", "children": [{ "id": "same", "type": "paragraph" }] },
        { "type": "paragraph" },
        { "id": null, "type": "paragraph" }
    ]));
    let b = doc.blocks();
    assert_eq!(b[0].id, "same");
    let ids = [&b[0].id, &b[1].id, &b[1].children[0].id, &b[2].id, &b[3].id];
    let unique: std::collections::HashSet<_> = ids.iter().collect();
    assert_eq!(unique.len(), ids.len());
    assert!(b[2].id.len() == 36, "a UUID is assigned");
    // Assigned ids are kept from then on.
    assert_eq!(RichText::from_json(&doc.to_json()).unwrap(), doc);
}

#[test]
fn text_runs_are_cleaned_and_merged() {
    let bold = json!({ "bold": true });
    let doc = ok(&para(&json!([
        text("a\u{0}b\u{7}"),
        text(""),
        text("c\r\nd"),
        { "type": "text", "text": "e", "styles": bold },
        { "type": "text", "text": "f", "styles": bold },
        { "type": "link", "href": "https://a.test", "content": [text("g"), text("h")] },
        { "type": "link", "href": "https://a.test", "content": [text("")] },
        { "type": "link", "href": "javascript:alert(1)", "content": [text("i")] },
        text("j")
    ])));
    let v: Value = serde_json::from_str(&doc.to_json()).unwrap();
    assert_eq!(
        v[0]["content"],
        json!([
            { "type": "text", "text": "abc\nd", "styles": {} },
            { "type": "text", "text": "ef", "styles": { "bold": true } },
            { "type": "link", "href": "https://a.test", "content": [{ "type": "text", "text": "gh", "styles": {} }] },
            { "type": "text", "text": "ij", "styles": {} }
        ])
    );
}

#[test]
fn refused_links_are_unwrapped_never_errors() {
    for href in [
        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        " javascript:alert(1)",
        "java\tscript:alert(1)",
        "data:text/html,x",
        "file:///etc/passwd",
        "http://a.test",
        "/relative",
        "relative",
    ] {
        let doc = ok(&para(
            &json!([{ "type": "link", "href": href, "content": [text("click")] }]),
        ));
        assert!(!doc.to_json().contains("\"link\""), "{href}");
        assert!(!doc.to_markdown().contains("]("), "{href}");
        assert_eq!(doc.text(), "click");
    }
}

#[test]
fn depth_limit() {
    ok(&nested(MAX_DEPTH));
    assert_eq!(key(&nested(MAX_DEPTH + 1)), "rich_text.too_deep");
    // Far past serde's own limit: refused before parsing, no stack overflow.
    let deep = format!("{}{}", "[".repeat(10_000), "]".repeat(10_000));
    assert_eq!(
        RichText::from_json(&deep).unwrap_err(),
        RichTextError::TOO_DEEP
    );
    let deep_blocks = r#"[{"type":"paragraph","children":"#.repeat(10_000);
    assert_eq!(
        RichText::from_json(&deep_blocks).unwrap_err(),
        RichTextError::TOO_DEEP
    );
}

#[test]
fn size_and_block_limits() {
    let big = format!(
        "[{{\"type\":\"paragraph\",\"content\":[{{\"type\":\"text\",\"text\":\"{}\"}}]}}]",
        "a".repeat(9 * 1024 * 1024)
    );
    assert_eq!(
        RichText::from_json(&big).unwrap_err().key(),
        "rich_text.too_large"
    );
    assert_eq!(
        RichText::from_markdown(&"a".repeat(MAX_JSON_BYTES + 1))
            .unwrap_err()
            .key(),
        "rich_text.too_large"
    );
    let many = format!(
        "[{}]",
        vec![r#"{"type":"divider"}"#; MAX_BLOCKS + 1].join(",")
    );
    assert_eq!(
        RichText::from_json(&many).unwrap_err().key(),
        "rich_text.too_large"
    );
}

#[test]
fn tables_are_checked() {
    let c = |t: &str| cell(&json!([text(t)]), &json!({}));
    let doc = ok(&table(&json!([
        { "cells": [c("a"), c("b")] },
        { "cells": [[text("c")], c("d\nd\te")] }
    ])));
    assert_eq!(doc.text(), "a\tb\nc\td d e");
    let v: Value = serde_json::from_str(&doc.to_json()).unwrap();
    assert_eq!(v[0]["content"]["columnWidths"], json!([null, null]));
    assert_eq!(
        v[0]["content"]["rows"][1]["cells"][0]["props"],
        json!({ "colspan": 1, "rowspan": 1, "backgroundColor": "default", "textColor": "default", "textAlignment": "left" })
    );

    // Spans laid out on a grid.
    let span = |cs: u32, rs: u32| cell(&json!([]), &json!({ "colspan": cs, "rowspan": rs }));
    ok(&table(&json!([
        { "cells": [span(2, 1), span(1, 2)] },
        { "cells": [c("a"), c("b")] }
    ])));
    let widths = json!([{ "type": "table", "content": { "columnWidths": [120, null, 80.5], "rows": [{ "cells": [c("a"), c("b"), c("c")] }] } }]);
    assert!(
        ok(&widths)
            .to_json()
            .contains(r#""columnWidths":[120,null,80.5]"#)
    );

    for rows in [
        json!([{ "cells": [c("a"), c("b")] }, { "cells": [c("c")] }]),
        json!([{ "cells": [span(1, 3)] }, { "cells": [] }]),
        json!([{ "cells": [span(0, 1)] }]),
        json!([{ "cells": [span(2, 2)] }, { "cells": [c("a")] }]),
        json!([{ "cells": [{ "type": "cell", "content": [] }] }]),
        json!([{ "cells": [{ "content": [], "x": 1 }] }]),
        json!([{ "cells": [1] }]),
        json!([{ "row": [] }]),
        json!([1]),
        json!({}),
    ] {
        assert_eq!(key(&table(&rows)), "rich_text.invalid_table", "{rows}");
    }
    for content in [
        json!({ "rows": [{ "cells": [c("a")] }], "columnWidths": [1, 2] }),
        json!({ "rows": [{ "cells": [c("a")] }], "columnWidths": ["1"] }),
        json!({ "rows": [{ "cells": [c("a")] }], "columnWidths": [-1] }),
        json!({ "type": "other", "rows": [] }),
        json!({ "rows": [], "x": 1 }),
        json!([]),
    ] {
        let doc = json!([{ "type": "table", "content": content }]);
        assert_eq!(key(&doc), "rich_text.invalid_table", "{content}");
    }
    assert_eq!(
        key(&json!([{ "type": "table" }])),
        "rich_text.invalid_table"
    );
    assert_eq!(
        key(&table(
            &json!([{ "cells": [cell(&json!([]), &json!({ "colspan": "2" }))] }])
        )),
        "rich_text.invalid_props"
    );

    let wide: Vec<Value> = (0..=MAX_TABLE_COLUMNS).map(|_| c("x")).collect();
    assert_eq!(
        key(&table(&json!([{ "cells": wide }]))),
        "rich_text.table_too_large"
    );
    let tall: Vec<Value> = (0..=MAX_TABLE_ROWS)
        .map(|_| json!({ "cells": [c("x")] }))
        .collect();
    assert_eq!(key(&table(&json!(tall))), "rich_text.table_too_large");
    let cells: Vec<Value> = (0..10).map(|_| c("x")).collect();
    let many: Vec<Value> = (0..2_001)
        .map(|_| json!({ "cells": cells.clone() }))
        .collect();
    assert_eq!(key(&table(&json!(many))), "rich_text.table_too_large");
}

#[test]
fn script_in_text_is_only_text() {
    let doc = ok(&para(&json!([text("<script>alert(1)</script>")])));
    assert_eq!(doc.text(), "<script>alert(1)</script>");
    assert!(doc.to_markdown().contains("\\<script\\>"));
}

#[test]
fn errors_map_to_core_validation() {
    let e = RichTextError::TOO_DEEP;
    assert_eq!(e.to_string(), "rich_text.too_deep");
    assert_eq!(
        e.for_field("note.body"),
        CoreError::Validation {
            field: "note.body",
            key: "rich_text.too_deep"
        }
    );
}

#[test]
fn plain_text_rules() {
    let doc = ok(&json!([
        { "type": "paragraph", "content": [text("  a \u{a0}\t b  ")] },
        { "type": "paragraph" },
        { "type": "paragraph" },
        { "type": "bulletListItem", "content": [text("puce\nsuite")], "children": [
            { "type": "numberedListItem", "props": { "start": 3 }, "content": [text("trois")] },
            { "type": "numberedListItem", "props": { "start": 9 }, "content": [text("quatre")] },
            { "type": "checkListItem", "props": { "checked": true }, "content": [text("fait")] },
            { "type": "numberedListItem", "content": [text("un")] }
        ] },
        { "type": "checkListItem", "content": [text("à faire")] },
        { "type": "codeBlock", "content": [text("  x  =  1  \n\n\n  y")] },
        { "type": "divider" },
        { "type": "heading", "content": [text("Titre")] },
        { "type": "paragraph" }
    ]));
    assert_eq!(
        doc.text(),
        " a b\n\n- puce\n  suite\n  3. trois\n  4. quatre\n  [x] fait\n  1. un\n[ ] à faire\n  x  =  1  \n\n\n  y\n---\nTitre"
    );
    assert_eq!(RichText::empty().text(), "");
    assert_eq!(ok(&json!([{ "type": "paragraph" }])).text(), "");
}

#[test]
fn empty_documents_and_columns() {
    let empty = RichText::empty();
    assert!(empty.is_empty());
    assert_eq!(empty.to_json(), "[]");
    let blank = ok(&json!([{ "type": "paragraph" }, { "type": "paragraph" }]));
    assert!(blank.is_empty());
    let cols = blank.to_columns();
    assert_eq!((cols.json, cols.text), (None, None));
    assert_eq!(RichText::from_column(None).unwrap(), RichText::empty());
    assert!(!ok(&json!([{ "type": "divider" }])).is_empty());
    assert!(
        !ok(&json!([{ "type": "paragraph", "children": [{ "type": "paragraph" }] }])).is_empty()
    );

    let doc = ok(&para(&json!([text("x")])));
    let cols = doc.to_columns();
    assert_eq!(cols.text.as_deref(), Some("x"));
    assert_eq!(RichText::from_column(cols.json.as_deref()).unwrap(), doc);
    assert_eq!(
        RichText::from_column(Some("[1]")).unwrap_err(),
        RichTextError::INVALID_JSON
    );
}

fn ids(blocks: &[Block], out: &mut Vec<String>) {
    for b in blocks {
        out.push(b.id.clone());
        ids(&b.children, out);
    }
}

#[test]
fn append_drops_trailing_blanks_and_reassigns_colliding_ids() {
    let mut base = ok(&json!([
        { "id": "a", "type": "paragraph", "content": [text("un")] },
        { "id": "b", "type": "paragraph" }
    ]));
    let other = ok(&json!([
        { "id": "a", "type": "paragraph", "content": [text("deux")], "children": [{ "id": "c", "type": "paragraph", "content": [text("trois")] }] }
    ]));
    let original = base.clone();
    base.append(&other).unwrap();
    assert_eq!(base.blocks().len(), 2);
    assert_eq!(base.text(), "un\ndeux\n  trois");
    let mut all = Vec::new();
    ids(base.blocks(), &mut all);
    assert_eq!(all[0], "a");
    assert_ne!(all[1], "a");
    assert_eq!(all[2], "c");

    let appended = RichText::is_append_of(&original, &base).expect("an append");
    assert_eq!(appended.len(), 1);
    assert!(
        matches!(&appended[0].kind, BlockKind::Paragraph { content, .. }
        if matches!(&content[0], InlineContent::Text(t) if t.text == "deux"))
    );

    // Equal (ids ignored, trailing blanks ignored): nothing appended.
    let same = ok(&json!([{ "id": "z", "type": "paragraph", "content": [text("un")] }]));
    assert_eq!(RichText::is_append_of(&original, &same), Some(Vec::new()));
    // A change or a removal is not an append.
    let edited = ok(
        &json!([{ "type": "paragraph", "content": [text("UN")] }, { "type": "paragraph", "content": [text("deux")] }]),
    );
    assert_eq!(RichText::is_append_of(&original, &edited), None);
    assert_eq!(RichText::is_append_of(&base, &original), None);
    // Trailing blank paragraphs of the candidate are not part of the append.
    let mut with_blank = original.clone();
    with_blank
        .append(&ok(
            &json!([{ "type": "paragraph", "content": [text("x")] }, { "type": "paragraph" }]),
        ))
        .unwrap();
    assert_eq!(
        RichText::is_append_of(&original, &with_blank)
            .unwrap()
            .len(),
        1
    );
    // Children are compared too.
    let parent = ok(
        &json!([{ "type": "bulletListItem", "content": [text("p")], "children": [{ "type": "paragraph", "content": [text("c")] }] }]),
    );
    let changed = ok(
        &json!([{ "type": "bulletListItem", "content": [text("p")], "children": [{ "type": "paragraph", "content": [text("C")] }] }]),
    );
    assert_eq!(RichText::is_append_of(&parent, &changed), None);
}

#[test]
fn markdown_in() {
    let md = "# Un\n\n#### Quatre\n\nTexte **gras** _ital_ ~~barré~~ `code` [lien](https://a.test) [mal](javascript:x) \
              [@Camille](harvey://person/0b7e5c1a-0000-7000-8000-000000000001) ![alt](https://a.test/i.png) <b>html</b>\n\
              ligne\\\nsuite\n\n- a\n  - b\n\n  para\n- [x] fait\n- [ ] à faire\n\n3. trois\n4. quatre\n\n\
              > cite un\n>\n> cite deux\n\n> [!WARNING]\n> attention\n> - liste\n\n```Rust extra\nfn x() {}\n```\n\n    indenté\n\n\
              | h1 | h2 |\n| --- | --- |\n| a | b | c |\n| d |\n\n---\n\n<div>bloc html</div>\n";
    let doc = RichText::from_markdown(md).unwrap();
    let types: Vec<&str> = doc.blocks().iter().map(|b| b.kind.type_name()).collect();
    assert_eq!(
        types,
        [
            "heading",
            "heading",
            "paragraph",
            "bulletListItem",
            "checkListItem",
            "checkListItem",
            "numberedListItem",
            "numberedListItem",
            "quote",
            "quote",
            "callout",
            "codeBlock",
            "codeBlock",
            "table",
            "divider"
        ]
    );
    let v: Value = serde_json::from_str(&doc.to_json()).unwrap();
    assert_eq!(v[1]["props"]["level"], 3);
    assert_eq!(v[6]["props"]["start"], 3);
    assert!(v[7]["props"].get("start").is_none());
    assert_eq!(v[10]["props"]["variant"], "warning");
    assert_eq!(v[11]["props"]["language"], "rust");
    assert_eq!(v[12]["props"]["language"], "text");
    assert_eq!(v[3]["children"][0]["type"], "bulletListItem");
    assert_eq!(v[3]["children"][1]["type"], "paragraph");
    let content = &v[2]["content"];
    assert!(
        content
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["type"] == "mention")
    );
    assert!(!doc.to_json().contains("javascript"));
    assert!(!doc.to_json().contains("<b>"));
    assert!(!doc.to_json().contains("bloc html"));
    assert!(!doc.to_json().contains("i.png"));
    assert_eq!(
        doc.text(),
        "Un\nQuatre\nTexte gras ital barré code lien mal @Camille alt html ligne\nsuite\n- a\n  - b\n  para\n[x] fait\n[ ] à faire\n3. trois\n4. quatre\ncite un\ncite deux\nattention\nliste\nfn x() {}\nindenté\nh1\th2\na\tb\nd\t\n---"
    );
}

#[test]
fn markdown_list_depth_is_limited() {
    let deep: String = (0..MAX_DEPTH + 1)
        .map(|i| format!("{}- x\n", "  ".repeat(i)))
        .collect();
    assert_eq!(
        RichText::from_markdown(&deep).unwrap_err(),
        RichTextError::TOO_DEEP
    );
    let quotes = format!("{} x\n", ">".repeat(10_000));
    assert_eq!(RichText::from_markdown(&quotes).unwrap().text(), "x");
    // A second paragraph in an item at `MAX_DEPTH` would be a child one level deeper.
    let mut loose: String = (0..MAX_DEPTH)
        .map(|i| format!("{}- x\n", "  ".repeat(i)))
        .collect();
    loose.push_str(&format!("\n{}para\n", "  ".repeat(MAX_DEPTH)));
    assert_eq!(
        RichText::from_markdown(&loose).unwrap_err(),
        RichTextError::TOO_DEEP
    );
}

#[test]
fn json_nesting_limit_admits_a_styled_link_in_a_table_at_max_depth() {
    let link = json!({ "type": "link", "href": "https://a.test", "content": [
        { "type": "text", "text": "x", "styles": { "bold": true } }
    ] });
    let mut v = table(&json!([{ "cells": [cell(&json!([link]), &json!({}))] }]));
    for _ in 1..MAX_DEPTH {
        v = json!([{ "type": "bulletListItem", "content": [], "children": v }]);
    }
    let doc = ok(&v);
    assert_eq!(RichText::from_json(&doc.to_json()).unwrap(), doc);
}

#[test]
fn markdown_round_trips_marks_breaks_and_lists() {
    let styled = |t: &str, s: &Value| json!({ "type": "text", "text": t, "styles": s });
    let doc = ok(&json!([
        { "type": "paragraph", "content": [
            text("foo"), styled("bar", &json!({ "italic": true })), text("baz")
        ] },
        { "type": "paragraph", "content": [
            styled("a", &json!({ "bold": true, "italic": true })), styled("b", &json!({ "bold": true }))
        ] },
        { "type": "table", "content": { "rows": [{ "cells": [[styled("a|b", &json!({ "code": true }))]] }] } }
    ]));
    let md = doc.to_markdown();
    let back = RichText::from_markdown(&md).unwrap();
    let strip = |d: &RichText| -> Value {
        let mut v: Value = serde_json::from_str(&d.to_json()).unwrap();
        strip_ids(&mut v);
        v
    };
    assert_eq!(strip(&back), strip(&doc), "{md}");
    assert_eq!(back.text(), doc.text());

    // A trailing line break is dropped, not turned into a literal backslash; leading spaces do not make code.
    let doc = ok(&json!([
        { "type": "paragraph", "content": [text("a\n")] },
        { "type": "bulletListItem", "content": [text("b\n")] },
        { "type": "paragraph", "content": [text("    pas du code")] },
        { "type": "paragraph", "content": [text("  1. pas une liste")] }
    ]));
    let back = RichText::from_markdown(&doc.to_markdown()).unwrap();
    assert_eq!(back.text(), "a\n- b\npas du code\n1. pas une liste");
    assert!(
        back.blocks()
            .iter()
            .all(|b| !matches!(b.kind, BlockKind::CodeBlock { .. })),
        "{}",
        doc.to_markdown()
    );
}

#[test]
fn markdown_digits_split_across_runs_are_not_a_list_marker() {
    // Two runs that differ only by a colour are written without marks: `1` + `. foo` must not become `1. foo`.
    let doc = ok(&json!([
        { "type": "paragraph", "content": [
            { "type": "text", "text": "1", "styles": { "textColor": "red" } },
            text(". foo")
        ] }
    ]));
    let md = doc.to_markdown();
    let back = RichText::from_markdown(&md).unwrap();
    assert!(
        matches!(back.blocks()[0].kind, BlockKind::Paragraph { .. }),
        "{md}"
    );
    assert_eq!(back.text(), "1. foo");
}

#[test]
fn markdown_out_round_trips() {
    let doc = ok(&json!([
        { "type": "heading", "props": { "level": 2 }, "content": [text("Titre *étoile*")] },
        { "type": "paragraph", "content": [
            text("1. pas une liste "),
            { "type": "text", "text": "gras", "styles": { "bold": true } },
            text(" "),
            { "type": "text", "text": "a`b", "styles": { "code": true } },
            text(" et\nretour")
        ] },
        { "type": "bulletListItem", "content": [text("- tiret")], "children": [
            { "type": "checkListItem", "props": { "checked": true }, "content": [text("fait")] }
        ] },
        { "type": "numberedListItem", "props": { "start": 5 }, "content": [text("cinq")] },
        { "type": "quote", "content": [text("citation")] },
        { "type": "callout", "props": { "variant": "success" }, "content": [text("astuce")] },
        { "type": "codeBlock", "props": { "language": "md" }, "content": [text("```\nx")] },
        { "type": "table", "content": { "rows": [{ "cells": [[text("a|b")], [text("c")]] }, { "cells": [[text("d")], [text("e")]] }] } },
        { "type": "divider" }
    ]));
    let md = doc.to_markdown();
    insta_like(&md);
    let back = RichText::from_markdown(&md).unwrap();
    let strip = |d: &RichText| -> Value {
        let mut v: Value = serde_json::from_str(&d.to_json()).unwrap();
        strip_ids(&mut v);
        v
    };
    assert_eq!(strip(&back), strip(&doc), "{md}");
}

/// The expected Markdown of `markdown_out_round_trips`, kept inline.
fn insta_like(md: &str) {
    assert!(md.contains("## Titre \\*étoile\\*\n"), "{md}");
    assert!(
        md.contains("1\\. pas une liste **gras** ``a`b`` et\\\nretour"),
        "{md}"
    );
    assert!(md.contains("- \\- tiret\n  - [x] fait\n"), "{md}");
    assert!(md.contains("5. cinq\n"), "{md}");
    assert!(md.contains("> [!TIP]\n> astuce\n"), "{md}");
    assert!(md.contains("````md\n```\nx\n````\n"), "{md}");
    assert!(
        md.contains("| a\\\\|b | c |\n| --- | --- |\n| d | e |\n"),
        "{md}"
    );
}

fn strip_ids(v: &mut Value) {
    match v {
        Value::Array(items) => items.iter_mut().for_each(strip_ids),
        Value::Object(map) => {
            if map.contains_key("children") {
                map.remove("id");
            }
            map.values_mut().for_each(strip_ids);
        }
        _ => {}
    }
}

#[test]
fn markdown_writes_mentions_dates_and_toggles() {
    let doc = ok(&json!([
        { "type": "toggleListItem", "content": [text("replié")], "children": [{ "type": "paragraph", "content": [text("dedans")] }] },
        { "type": "paragraph", "content": [
            { "type": "mention", "props": { "entity": "matter", "id": "0b7e5c1a-0000-7000-8000-000000000015", "label": "A [b]" } },
            text(" le "),
            { "type": "date", "props": { "date": "2027-03-12" } },
            { "type": "text", "text": " souligné", "styles": { "underline": true, "textColor": "red" } }
        ] },
        { "type": "paragraph", "content": [], "children": [{ "type": "quote", "content": [text("enfant")] }] }
    ]));
    assert_eq!(
        doc.to_markdown(),
        "- replié\n\n  dedans\n\n[@A \\[b\\]](harvey://matter/0b7e5c1a-0000-7000-8000-000000000015) le 12/03/2027 souligné\n\n> enfant\n"
    );
    assert_eq!(RichText::empty().to_markdown(), "");
}

#[test]
fn debug_prints_counts_only() {
    let marker = "SECRET-MARKER";
    let doc = ok(&json!([
        { "type": "paragraph", "content": [
            text(marker),
            { "type": "link", "href": format!("https://{marker}.test"), "content": [text(marker)] },
            { "type": "mention", "props": { "entity": "person", "id": "0b7e5c1a-0000-7000-8000-000000000001", "label": marker } },
            { "type": "date", "props": { "date": "2027-01-01" } }
        ] },
        { "type": "codeBlock", "props": { "language": "secret-marker" }, "content": [text(marker)] },
        { "type": "table", "content": { "rows": [{ "cells": [[text(marker)]] }] } }
    ]));
    let mut outputs = vec![
        format!("{doc:?}"),
        format!("{:?}", doc.document()),
        format!("{:?}", doc.to_columns()),
    ];
    for b in doc.blocks() {
        outputs.push(format!("{b:?} {:?}", b.kind));
        if let BlockKind::Table { content, .. } = &b.kind {
            outputs.push(format!(
                "{content:?} {:?} {:?}",
                content.rows, content.rows[0].cells
            ));
        }
        if let BlockKind::CodeBlock { props, .. } = &b.kind {
            outputs.push(format!("{props:?}"));
        }
        for item in b.kind.inline().unwrap_or_default() {
            outputs.push(format!("{item:?}"));
            if let InlineContent::Link(l) = item {
                outputs.push(format!("{:?}", l.content));
            }
        }
    }
    for out in outputs {
        assert!(!out.to_ascii_lowercase().contains("secret-marker"), "{out}");
        assert!(!out.contains("2027"), "{out}");
    }
}

#[test]
fn canonical_json_stays_readable() {
    // Small input, large canonical JSON (ids, default props, `styles`): refused, so `to_json` always reads back.
    let n = 70_000;
    let raw = format!(
        "[{}]",
        vec![r#"{"type":"paragraph","content":[{"type":"text","text":"a"}]}"#; n].join(",")
    );
    assert!(raw.len() < MAX_JSON_BYTES);
    assert_eq!(
        RichText::from_json(&raw).unwrap_err(),
        RichTextError::TOO_LARGE
    );
    let md = "- a\n".repeat(n);
    assert_eq!(
        RichText::from_markdown(&md).unwrap_err(),
        RichTextError::TOO_LARGE
    );

    // `append` keeps the same limits and leaves the document unchanged when refused.
    let half = format!(
        "[{}]",
        vec![r#"{"type":"paragraph","content":[{"type":"text","text":"a"}]}"#; 20_000].join(",")
    );
    let mut doc = RichText::from_json(&half).unwrap();
    let before = doc.clone();
    assert_eq!(
        doc.append(&before.clone()).unwrap_err(),
        RichTextError::TOO_LARGE
    );
    assert_eq!(doc, before);
}

#[test]
fn stored_columns_get_headroom() {
    // A canonical document between the input limit and the stored limit: refused as input, read from a column.
    let block = |i: usize| {
        format!(
            r#"{{"id":"b{i}","type":"paragraph","props":{{"backgroundColor":"default","textColor":"default","textAlignment":"left"}},"content":[{{"type":"text","text":"a","styles":{{}}}}],"children":[]}}"#
        )
    };
    let stored = format!("[{}]", (0..70_000).map(block).collect::<Vec<_>>().join(","));
    assert!(stored.len() > MAX_JSON_BYTES && stored.len() < MAX_STORED_JSON_BYTES);
    assert_eq!(
        RichText::from_json(&stored).unwrap_err(),
        RichTextError::TOO_LARGE
    );
    let doc = RichText::from_column(Some(&stored)).expect("stored JSON reads back");
    assert_eq!(doc.blocks().len(), 70_000);
    assert_eq!(doc.to_json(), stored);
    // Past the stored limit it is still refused, before parsing.
    let huge = format!("[{}]", " ".repeat(MAX_STORED_JSON_BYTES));
    assert_eq!(
        RichText::from_column(Some(&huge)).unwrap_err(),
        RichTextError::TOO_LARGE
    );
}

#[test]
fn null_optional_props_read_as_unset() {
    let doc = ok(&json!([
        { "type": "numberedListItem", "props": { "start": null }, "content": [
            { "type": "text", "text": "x", "styles": { "textColor": null, "backgroundColor": null } }
        ] }
    ]));
    assert!(!doc.to_json().contains("null"), "{}", doc.to_json());
}

#[test]
fn markdown_keeps_quoted_code_lines_entity_hrefs_and_blank_code_spans() {
    let quoted = RichText::from_markdown("> ```\n> a\n> b\n> ```\n").unwrap();
    assert_eq!(quoted.text(), "a\nb");

    let doc = ok(&para(&json!([
        { "type": "link", "href": "https://a.test/?x&amp;y", "content": [text("l")] },
        text(" "),
        { "type": "text", "text": "   ", "styles": { "code": true } }
    ])));
    let back = RichText::from_markdown(&doc.to_markdown()).unwrap();
    let mut want: Value = serde_json::from_str(&doc.to_json()).unwrap();
    let got: Value = serde_json::from_str(&back.to_json()).unwrap();
    want[0]["id"] = got[0]["id"].clone();
    assert_eq!(got, want);
}

#[test]
fn markdown_item_content_is_its_first_block_only() {
    // A paragraph after a code block, quote or heading of the same item is a child: it never jumps ahead.
    for (md, want) in [
        (
            "- ```sh\n  cmd\n  ```\n\n  Then run.\n",
            "-\n  cmd\n  Then run.",
        ),
        ("- # H\n\n  text\n", "-\n  H\n  text"),
        ("- > q\n\n  text\n", "-\n  q\n  text"),
    ] {
        assert_eq!(RichText::from_markdown(md).unwrap().text(), want, "{md:?}");
    }
}

#[test]
fn spanned_cells_keep_their_column_in_markdown_and_text() {
    let doc = ok(&table(&json!([
        { "cells": [cell(&json!([text("A")]), &json!({ "rowspan": 2 })), cell(&json!([text("B")]), &json!({}))] },
        { "cells": [cell(&json!([text("C")]), &json!({}))] },
        { "cells": [cell(&json!([text("D")]), &json!({ "colspan": 2 }))] }
    ])));
    assert_eq!(doc.text(), "A\tB\n\tC\nD\t");
    assert_eq!(
        doc.to_markdown(),
        "| A | B |\n| --- | --- |\n|  | C |\n| D |  |\n"
    );
}

#[test]
fn marks_next_to_punctuation_never_leak_as_text() {
    let s = |t: &str, styles: Value| json!({ "type": "text", "text": t, "styles": styles });
    let b = json!({ "bold": true });
    let i = json!({ "italic": true });
    let st = json!({ "strike": true });
    let cases = [
        vec![s("x", json!({})), s("(y)", i.clone())],
        vec![s("x", json!({})), s("\"q\"", b.clone()), s("y", json!({}))],
        vec![s("a", json!({})), s("-b-", st.clone()), s("c", json!({}))],
        vec![s("(", json!({})), s("a", b.clone()), s(")", json!({}))],
        vec![s("a", b.clone()), s(".", i.clone()), s("b", b.clone())],
        vec![
            s("a", json!({ "bold": true, "italic": true })),
            s("b", b.clone()),
        ],
        vec![
            s("foo", json!({})),
            s("bar", i.clone()),
            s("baz", json!({})),
        ],
        vec![s("«", json!({})), s("cité", i), s("»", json!({}))],
    ];
    for content in cases {
        let doc = ok(&para(&json!(content)));
        let md = doc.to_markdown();
        let back = RichText::from_markdown(&md).unwrap();
        assert_eq!(back.text(), doc.text(), "{md}");
        assert!(
            !back.text().contains('*') && !back.text().contains('~'),
            "{md}"
        );
    }
    // Marks that do parse are kept.
    let kept = ok(&para(&json!([
        s("foo", json!({})),
        s("bar", json!({ "italic": true })),
        s("baz", json!({}))
    ])));
    assert_eq!(kept.to_markdown(), "foo*bar*baz\n");
}

#[test]
fn pipes_in_table_cells_keep_the_table() {
    let link = json!({ "type": "link", "href": "https://a.test/x|y", "content": [text("l")] });
    let doc = ok(&json!([{ "type": "table", "content": { "rows": [
        { "cells": [[link], [text("a|b")]] },
        { "cells": [[text("c")], [{ "type": "text", "text": "d|e", "styles": { "code": true } }]] }
    ] } }]));
    let back = RichText::from_markdown(&doc.to_markdown()).unwrap();
    assert_eq!(
        back.blocks()[0].kind.type_name(),
        "table",
        "{}",
        doc.to_markdown()
    );
    assert_eq!(back.text(), doc.text());
    assert!(back.to_json().contains("https://a.test/x|y"));
}

#[test]
fn table_header_rows_and_cols_round_trip_in_editor_order() {
    let c = |t: &str| cell(&json!([text(t)]), &json!({}));
    let content = |extra: Value| {
        let mut m = json!({ "type": "tableContent", "columnWidths": [null, null], "rows": [
            { "cells": [c("a"), c("b")] }, { "cells": [c("c"), c("d")] }
        ] });
        m.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        json!([{ "type": "table", "content": m }])
    };
    let doc = ok(&content(json!({ "headerRows": 1, "headerCols": 2 })));
    let json = doc.to_json();
    // BlockNote's order: type, columnWidths, headerRows, headerCols, rows.
    let at = |k: &str| json.find(&format!("\"{k}\":")).unwrap();
    assert!(at("type") < at("columnWidths") && at("columnWidths") < at("headerRows"));
    assert!(at("headerRows") < at("headerCols") && at("headerCols") < at("rows"));
    assert_eq!(RichText::from_json(&json).unwrap(), doc);
    // Only when set: absent and `null` write nothing.
    for extra in [json!({}), json!({ "headerRows": null, "headerCols": null })] {
        let json = ok(&content(extra)).to_json();
        assert!(!json.contains("headerRows") && !json.contains("headerCols"));
    }
    for extra in [
        json!({ "headerRows": 3 }),
        json!({ "headerCols": 3 }),
        json!({ "headerRows": -1 }),
        json!({ "headerRows": "1" }),
        json!({ "headerCols": 1.5 }),
    ] {
        assert_eq!(
            key(&content(extra.clone())),
            "rich_text.invalid_table",
            "{extra}"
        );
    }
}
