//! Property tests of `harvey_core::richtext` (spec "Tests and acceptance").

use harvey_core::links::is_allowed_href;
use harvey_core::richtext::RichText;
use proptest::prelude::*;
use serde_json::{Value, json};

/// Any JSON value, with the keys and type names the walk looks for, so it reaches the deep checks.
fn any_json() -> impl Strategy<Value = Value> {
    let key = prop_oneof![
        Just("type".to_owned()),
        Just("id".to_owned()),
        Just("props".to_owned()),
        Just("content".to_owned()),
        Just("children".to_owned()),
        Just("text".to_owned()),
        Just("styles".to_owned()),
        Just("href".to_owned()),
        Just("rows".to_owned()),
        Just("cells".to_owned()),
        "[a-zA-Z]{1,8}",
    ];
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::from),
        any::<i64>().prop_map(Value::from),
        any::<f64>().prop_map(Value::from),
        prop_oneof![
            Just("paragraph"),
            Just("heading"),
            Just("table"),
            Just("tableCell"),
            Just("text"),
            Just("link"),
            Just("mention"),
            Just("date"),
            Just("javascript:x"),
            Just("https://a.test"),
            Just("2027-01-01"),
        ]
        .prop_map(Value::from),
        ".{0,12}".prop_map(Value::from),
    ];
    leaf.prop_recursive(6, 64, 6, move |inner| {
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..6).prop_map(Value::Array),
            prop::collection::btree_map(key.clone(), inner, 0..6)
                .prop_map(|m| Value::Object(m.into_iter().collect())),
        ]
    })
}

/// A word that exercises Markdown escaping.
fn word() -> impl Strategy<Value = String> {
    "[a-zA-Zé0-9*_#<>`|\\[\\]!&().,:;'\"«»~-]{1,8}"
}

fn styles() -> impl Strategy<Value = Value> {
    (any::<bool>(), any::<bool>(), any::<bool>(), any::<bool>()).prop_map(|(b, i, s, c)| {
        let mut m = serde_json::Map::new();
        for (on, k) in [(b, "bold"), (i, "italic"), (s, "strike"), (c, "code")] {
            if on {
                m.insert(k.into(), true.into());
            }
        }
        Value::Object(m)
    })
}

fn href() -> impl Strategy<Value = String> {
    prop_oneof![
        "[a-z]{1,8}".prop_map(|p| format!("https://exemple.test/{p}")),
        Just("mailto:a@exemple.test".to_owned()),
        Just("javascript:alert(1)".to_owned()),
        Just(" JaVaScRiPt:alert(1)".to_owned()),
        Just("data:text/html,x".to_owned()),
        Just("file:///etc".to_owned()),
        Just("http://exemple.test".to_owned()),
        Just("/relative".to_owned()),
    ]
}

/// Inline content of the Markdown round-trip subset: styled words separated by plain spaces, links, mentions.
fn inline() -> impl Strategy<Value = Value> {
    let item = prop_oneof![
        4 => (word(), styles()).prop_map(|(w, s)| json!({ "type": "text", "text": w, "styles": s })),
        1 => ("[a-z]{1,6}", "[a-z]{1,8}").prop_map(|(w, p)| json!({
            "type": "link", "href": format!("https://exemple.test/{p}"),
            "content": [{ "type": "text", "text": w, "styles": {} }]
        })),
        1 => "[A-Za-zé]{1,8}".prop_map(|l| json!({ "type": "mention", "props": {
            "entity": "company", "id": "0b7e5c1a-0000-7000-8000-00000000000b", "label": l
        } })),
    ];
    prop::collection::vec(item, 1..5).prop_map(|items| {
        let mut out = Vec::new();
        for (i, item) in items.into_iter().enumerate() {
            if i > 0 {
                out.push(json!({ "type": "text", "text": " ", "styles": {} }));
            }
            out.push(item);
        }
        Value::Array(out)
    })
}

fn leaf_block() -> impl Strategy<Value = Value> {
    prop_oneof![
        inline().prop_map(|c| json!({ "type": "paragraph", "content": c })),
        (1u8..=3, inline())
            .prop_map(|(l, c)| json!({ "type": "heading", "props": { "level": l }, "content": c })),
        inline().prop_map(|c| json!({ "type": "quote", "content": c })),
        (
            prop_oneof![
                Just("info"),
                Just("warning"),
                Just("success"),
                Just("error")
            ],
            inline()
        )
            .prop_map(
                |(v, c)| json!({ "type": "callout", "props": { "variant": v }, "content": c })
            ),
        (
            prop_oneof![Just("text"), Just("rust"), Just("c++")],
            "[a-z`{} ]{1,12}(\n[a-z`{} ]{1,12}){0,2}"
        )
            .prop_map(
                |(l, t)| json!({ "type": "codeBlock", "props": { "language": l },
                "content": [{ "type": "text", "text": t, "styles": {} }] })
            ),
        (1usize..4, 1usize..4).prop_flat_map(|(w, h)| {
            prop::collection::vec(prop::collection::vec(word(), w), h).prop_map(|rows| {
                let rows: Vec<Value> = rows
                    .into_iter()
                    .map(|cells| {
                        json!({ "cells": cells.into_iter()
                        .map(|t| json!([{ "type": "text", "text": t, "styles": {} }]))
                        .collect::<Vec<_>>() })
                    })
                    .collect();
                json!({ "type": "table", "content": { "rows": rows } })
            })
        }),
        Just(json!({ "type": "divider" })),
    ]
}

/// List items nest list items only (other children are flattened by Markdown).
fn list_item() -> impl Strategy<Value = Value> {
    let item = |inner: BoxedStrategy<Vec<Value>>| {
        (0usize..3, inline(), any::<bool>(), inner).prop_map(|(kind, c, checked, children)| match kind {
            0 => json!({ "type": "bulletListItem", "content": c, "children": children }),
            1 => json!({ "type": "numberedListItem", "content": c, "children": children }),
            _ => json!({ "type": "checkListItem", "props": { "checked": checked }, "content": c, "children": children }),
        })
    };
    let leaf = item(Just(Vec::new()).boxed());
    leaf.prop_recursive(3, 12, 3, move |inner| {
        item(prop::collection::vec(inner, 0..3).boxed())
    })
}

fn subset_document() -> impl Strategy<Value = Value> {
    prop::collection::vec(prop_oneof![2 => leaf_block(), 1 => list_item()], 0..8)
        .prop_map(Value::Array)
}

/// A document with links of every kind, refused ones included.
fn linked_document() -> impl Strategy<Value = Value> {
    prop::collection::vec((href(), word()), 1..6).prop_map(|links| {
        let content: Vec<Value> = links
            .into_iter()
            .map(|(h, w)| json!({ "type": "link", "href": h, "content": [{ "type": "text", "text": w, "styles": {} }] }))
            .collect();
        json!([
            { "type": "paragraph", "content": content.clone() },
            { "type": "table", "content": { "rows": [{ "cells": [content] }] } }
        ])
    })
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

fn without_ids(doc: &RichText) -> Value {
    let mut v: Value = serde_json::from_str(&doc.to_json()).unwrap();
    strip_ids(&mut v);
    v
}

fn hrefs(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::Array(items) => items.iter().for_each(|i| hrefs(i, out)),
        Value::Object(map) => {
            if let Some(Value::String(h)) = map.get("href") {
                out.push(h.clone());
            }
            map.values().for_each(|i| hrefs(i, out));
        }
        _ => {}
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn never_panics_on_strings(s in ".{0,200}") {
        let _ = RichText::from_json(&s);
        let _ = RichText::from_markdown(&s);
    }

    #[test]
    fn never_panics_on_json_values(v in any_json()) {
        let raw = v.to_string();
        if let Ok(doc) = RichText::from_json(&raw) {
            let again = RichText::from_json(&doc.to_json()).unwrap();
            prop_assert_eq!(&again, &doc);
            let _ = doc.to_markdown();
        }
        let wrapped = json!([{ "type": "paragraph", "content": [v] }]).to_string();
        let _ = RichText::from_json(&wrapped);
    }

    #[test]
    fn json_round_trip_is_idempotent(v in subset_document()) {
        let doc = RichText::from_json(&v.to_string()).unwrap();
        let json = doc.to_json();
        let again = RichText::from_json(&json).unwrap();
        prop_assert_eq!(&again, &doc);
        prop_assert_eq!(again.to_json(), json);
    }

    #[test]
    fn markdown_round_trip_keeps_structure(v in subset_document()) {
        let doc = RichText::from_json(&v.to_string()).unwrap();
        let md = doc.to_markdown();
        let back = RichText::from_markdown(&md).unwrap();
        prop_assert_eq!(without_ids(&back), without_ids(&doc), "markdown:\n{}", md);
        prop_assert_eq!(back.text(), doc.text());
    }

    #[test]
    fn markdown_never_shows_marks_as_text(content in prop::collection::vec((word(), styles()), 1..6)) {
        // Styled runs touching each other and punctuation: marks that cannot be delimiters are dropped.
        let content: Vec<Value> = content
            .into_iter()
            .map(|(w, s)| json!({ "type": "text", "text": w, "styles": s }))
            .collect();
        let doc = RichText::from_json(&json!([{ "type": "paragraph", "content": content }]).to_string()).unwrap();
        let md = doc.to_markdown();
        let back = RichText::from_markdown(&md).unwrap();
        prop_assert_eq!(back.text(), doc.text(), "markdown:\n{}", md);
    }

    #[test]
    fn no_output_keeps_a_refused_link(v in linked_document()) {
        let doc = RichText::from_json(&v.to_string()).unwrap();
        let mut found = Vec::new();
        hrefs(&serde_json::from_str(&doc.to_json()).unwrap(), &mut found);
        for h in &found {
            prop_assert!(is_allowed_href(h), "{}", h);
        }
        let md = doc.to_markdown();
        for bad in ["javascript:", "JaVaScRiPt:", "data:", "file:", "http://", "(/relative"] {
            prop_assert!(!md.contains(bad), "{}", md);
        }
        let back = RichText::from_markdown(&md).unwrap();
        let mut found = Vec::new();
        hrefs(&serde_json::from_str(&back.to_json()).unwrap(), &mut found);
        prop_assert!(found.iter().all(|h| is_allowed_href(h)));
    }

    #[test]
    fn markdown_never_yields_a_refused_link(
        text in ".{0,40}",
        h in href(),
    ) {
        let md = format!("{text} [x]({h}) <{h}> [y][r]\n\n[r]: {h}\n");
        let doc = RichText::from_markdown(&md).unwrap();
        let mut found = Vec::new();
        hrefs(&serde_json::from_str(&doc.to_json()).unwrap(), &mut found);
        prop_assert!(found.iter().all(|h| is_allowed_href(h)));
    }
}
