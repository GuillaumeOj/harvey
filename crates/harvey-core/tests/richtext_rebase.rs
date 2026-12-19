//! `richtext::rebase` and `RichText::same_content` (#52, api-contract §2): table-driven.

use std::collections::HashSet;

use harvey_core::richtext::{Block, MAX_JSON_BYTES, Rebase, RichText, rebase};

/// Paragraphs `(id, text)`; an empty text is an empty paragraph.
fn doc(paragraphs: &[(&str, &str)]) -> RichText {
    let blocks: Vec<String> = paragraphs
        .iter()
        .map(|(id, text)| {
            let content = if text.is_empty() {
                String::from("[]")
            } else {
                format!(r#"[{{"type":"text","text":"{text}","styles":{{}}}}]"#)
            };
            format!(r#"{{"id":"{id}","type":"paragraph","content":{content},"children":[]}}"#)
        })
        .collect();
    RichText::from_json(&format!("[{}]", blocks.join(","))).unwrap()
}

fn ids(blocks: &[Block]) -> Vec<&str> {
    blocks.iter().map(|b| b.id.as_str()).collect()
}

/// What a case expects: `Rebased` carries the expected document (compared by content) and `appended`.
enum Want {
    Same,
    Rebased(RichText, usize),
    Reload,
}

#[test]
fn rebase_cases() {
    let base = doc(&[("a", "un"), ("b", "deux")]);
    let local = doc(&[("a", "un"), ("b", "deux et plus")]);
    let cases: Vec<(&str, RichText, RichText, RichText, Want)> = vec![
        (
            "our own save landed (ids differ)",
            base.clone(),
            local.clone(),
            doc(&[("x", "un"), ("y", "deux et plus")]),
            Want::Same,
        ),
        (
            "same, trailing empty paragraphs ignored",
            base.clone(),
            doc(&[("a", "un"), ("b", "deux"), ("c", "")]),
            doc(&[("a", "un"), ("b", "deux")]),
            Want::Same,
        ),
        (
            "same is checked before append",
            base.clone(),
            doc(&[("a", "un"), ("b", "deux"), ("c", "trois")]),
            doc(&[("a", "un"), ("b", "deux"), ("c", "trois")]),
            Want::Same,
        ),
        (
            "pure remote append",
            base.clone(),
            local.clone(),
            doc(&[
                ("a", "un"),
                ("b", "deux"),
                ("c", "ajout"),
                ("d", "encore"),
                ("e", ""),
            ]),
            Want::Rebased(
                doc(&[
                    ("a", "un"),
                    ("b", "deux et plus"),
                    ("c", "ajout"),
                    ("d", "encore"),
                ]),
                2,
            ),
        ),
        (
            "append after the base's trailing empty paragraph",
            doc(&[("a", "un"), ("z", "")]),
            doc(&[("a", "un mod")]),
            doc(&[("a", "un"), ("c", "ajout")]),
            Want::Rebased(doc(&[("a", "un mod"), ("c", "ajout")]), 1),
        ),
        (
            "only another field changed",
            base.clone(),
            local.clone(),
            doc(&[("a", "un"), ("b", "deux")]),
            Want::Rebased(local.clone(), 0),
        ),
        (
            "remote edit",
            base.clone(),
            local.clone(),
            doc(&[("a", "UN"), ("b", "deux")]),
            Want::Reload,
        ),
        (
            "remote edit and append",
            base.clone(),
            local.clone(),
            doc(&[("a", "UN"), ("b", "deux"), ("c", "ajout")]),
            Want::Reload,
        ),
        (
            "remote delete",
            base.clone(),
            local.clone(),
            doc(&[("a", "un")]),
            Want::Reload,
        ),
        (
            "remote cleared",
            base.clone(),
            local.clone(),
            RichText::empty(),
            Want::Reload,
        ),
        (
            "empty base, remote wrote, local wrote",
            RichText::empty(),
            doc(&[("a", "local")]),
            doc(&[("r", "remote")]),
            Want::Rebased(doc(&[("a", "local"), ("r", "remote")]), 1),
        ),
    ];
    for (name, base, local, latest, want) in cases {
        let got = rebase(&base, &local, &latest);
        match (want, got) {
            (Want::Same, Rebase::Same) | (Want::Reload, Rebase::Reload) => {}
            (Want::Rebased(expected, n), Rebase::Rebased { document, appended }) => {
                assert_eq!(appended, n, "{name}");
                assert!(
                    document.same_content(&expected),
                    "{name}: {:?} vs {:?}",
                    document.text(),
                    expected.text()
                );
            }
            (_, got) => panic!("{name}: got {got:?}"),
        }
    }
}

#[test]
fn appended_blocks_that_collide_with_local_ids_are_renamed() {
    let base = doc(&[("a", "un")]);
    // The local editor added `n1`; the remote append also used `n1` (and `a`).
    let local = doc(&[("a", "un"), ("n1", "local")]);
    let latest = doc(&[("a", "un"), ("n1", "remote"), ("n2", "remote deux")]);
    let Rebase::Rebased { document, appended } = rebase(&base, &local, &latest) else {
        panic!("expected a rebase");
    };
    assert_eq!(appended, 2);
    let got = ids(document.blocks());
    assert_eq!(&got[..2], ["a", "n1"]);
    assert_eq!(got[3], "n2");
    assert_ne!(got[2], "n1");
    assert_eq!(got.iter().collect::<HashSet<_>>().len(), got.len());
    assert!(document.text().contains("local") && document.text().contains("remote deux"));
    assert!(document.same_content(&doc(&[
        ("x", "un"),
        ("y", "local"),
        ("z", "remote"),
        ("w", "remote deux"),
    ])));
}

#[test]
fn rebased_local_keeps_its_trailing_empty_paragraph_when_nothing_was_appended() {
    let base = doc(&[("a", "un")]);
    let local = doc(&[("a", "un"), ("b", "")]);
    let latest = doc(&[("a", "un mod")]);
    assert_eq!(rebase(&base, &local, &latest), Rebase::Reload);
    let latest = doc(&[("a", "un")]);
    // `local` has the same content as `latest`: same wins.
    assert_eq!(rebase(&base, &local, &latest), Rebase::Same);
    let local = doc(&[("a", "deux"), ("b", "")]);
    assert_eq!(
        rebase(&base, &local, &latest),
        Rebase::Rebased {
            document: local.clone(),
            appended: 0
        }
    );
}

#[test]
fn append_over_the_size_limit_reloads() {
    // Each document fits on its own; together their JSON is over `MAX_JSON_BYTES`.
    let big = |id: &str, bytes: usize| doc(&[(id, &"x".repeat(bytes))]);
    let base = RichText::empty();
    let local = big("l", MAX_JSON_BYTES * 3 / 4);
    let latest = big("r", MAX_JSON_BYTES / 2);
    assert_eq!(rebase(&base, &local, &latest), Rebase::Reload);
}

#[test]
fn same_content_ignores_ids_and_trailing_empty_paragraphs() {
    let a = doc(&[("a", "un"), ("b", "")]);
    let z = doc(&[("z", "un")]);
    // Symmetric: the hook also calls `rebase(base, unconfirmed, latest)` to recognise its own landed save.
    assert!(a.same_content(&z) && z.same_content(&a));
    assert_eq!(rebase(&RichText::empty(), &z, &a), Rebase::Same);
    assert_eq!(rebase(&RichText::empty(), &a, &z), Rebase::Same);
    assert!(a.same_content(&a));
    assert!(RichText::empty().same_content(&doc(&[("a", ""), ("b", "")])));
    assert!(!a.same_content(&doc(&[("a", "deux")])));
    assert!(!a.same_content(&doc(&[("a", "un"), ("b", "deux")])));
    // A leading empty paragraph is content.
    assert!(!a.same_content(&doc(&[("e", ""), ("a", "un")])));
    // Children count.
    let nested = RichText::from_json(
        r#"[{"id":"a","type":"paragraph","content":[{"type":"text","text":"un","styles":{}}],
            "children":[{"id":"c","type":"paragraph","content":[],"children":[]}]}]"#,
    )
    .unwrap();
    assert!(!a.same_content(&nested));
}

#[test]
fn debug_shows_no_content() {
    let secret = "Jeanne Dupont";
    let local = doc(&[("a", secret)]);
    let got = rebase(&RichText::empty(), &doc(&[("b", "x")]), &local);
    let shown = format!("{got:?}");
    assert!(
        shown.starts_with("Rebased") && !shown.contains(secret),
        "{shown}"
    );
}
