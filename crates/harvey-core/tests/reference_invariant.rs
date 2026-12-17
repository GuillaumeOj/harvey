//! Proptest of the reference-list invariant (#39): after any sequence of service calls on a seeded database, every
//! list has exactly one default, the default is active, and every semantic of a status list keeps an active value.

mod common;

use common::{Fixture, check_invariant};
use harvey_core::CoreError;
use harvey_core::reference::{RefColor, RefCreate, RefList, RefPatch};
use proptest::prelude::*;

/// One service call. `list` and `pick` are reduced modulo the list count and the list's length.
#[derive(Debug, Clone)]
enum Op {
    Create {
        list: usize,
        label: u8,
        semantic: usize,
    },
    SetDefault {
        list: usize,
        pick: usize,
    },
    Undefault {
        list: usize,
        pick: usize,
    },
    Active {
        list: usize,
        pick: usize,
        active: bool,
    },
    Delete {
        list: usize,
        pick: usize,
    },
    Rotate {
        list: usize,
        by: usize,
    },
}

fn op() -> impl Strategy<Value = Op> {
    prop_oneof![
        (any::<usize>(), 0u8..6, any::<usize>()).prop_map(|(list, label, semantic)| Op::Create {
            list,
            label,
            semantic
        }),
        (any::<usize>(), any::<usize>()).prop_map(|(list, pick)| Op::SetDefault { list, pick }),
        (any::<usize>(), any::<usize>()).prop_map(|(list, pick)| Op::Undefault { list, pick }),
        (any::<usize>(), any::<usize>(), any::<bool>())
            .prop_map(|(list, pick, active)| Op::Active { list, pick, active }),
        (any::<usize>(), any::<usize>()).prop_map(|(list, pick)| Op::Delete { list, pick }),
        (any::<usize>(), any::<usize>()).prop_map(|(list, by)| Op::Rotate { list, by }),
    ]
}

/// The refusals a rule may give; anything else (`Internal`, `Storage`, …) fails the property.
fn is_rule_error(e: CoreError) -> bool {
    matches!(e, CoreError::Validation { .. } | CoreError::Conflict { .. })
}

async fn apply(f: &Fixture, op: &Op) -> Result<(), CoreError> {
    let list_of = |i: usize| RefList::ALL[i % RefList::ALL.len()];
    let pick = |list: RefList, i: usize| async move {
        let values = f.svc.list(list).await.unwrap();
        values[i % values.len()].id
    };
    match *op {
        Op::Create {
            list,
            label,
            semantic,
        } => {
            let list = list_of(list);
            let semantics = list.semantics();
            let input = RefCreate {
                list,
                label: format!("Valeur {label}"),
                color: RefColor::rotation(usize::from(label)),
                semantic: (!semantics.is_empty()).then(|| semantics[semantic % semantics.len()]),
                code: None,
            };
            f.svc.create(&input).await.map(drop)
        }
        Op::SetDefault { list, pick: i } | Op::Undefault { list, pick: i } => {
            let list = list_of(list);
            let patch = RefPatch {
                is_default: Some(matches!(op, Op::SetDefault { .. })),
                ..RefPatch::default()
            };
            f.svc.update(pick(list, i).await, &patch).await.map(drop)
        }
        Op::Active {
            list,
            pick: i,
            active,
        } => {
            let list = list_of(list);
            f.svc
                .deactivate(pick(list, i).await, active)
                .await
                .map(drop)
        }
        Op::Delete { list, pick: i } => {
            let list = list_of(list);
            f.svc.delete(pick(list, i).await).await
        }
        Op::Rotate { list, by } => {
            let list = list_of(list);
            let mut ids: Vec<_> = f
                .svc
                .list(list)
                .await
                .unwrap()
                .iter()
                .map(|v| v.id)
                .collect();
            let len = ids.len();
            ids.rotate_left(by % len);
            f.svc.reorder(list, &ids).await.map(drop)
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 64, ..ProptestConfig::default() })]

    #[test]
    fn invariant_holds_after_any_sequence(ops in proptest::collection::vec(op(), 1..40)) {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let f = Fixture::seeded().await;
            for op in &ops {
                if let Err(e) = apply(&f, op).await {
                    assert!(is_rule_error(e), "{op:?}: {e:?}");
                }
                check_invariant(&f.svc).await;
            }
            // Positions stay unique within a list.
            for list in RefList::ALL {
                let values = f.svc.list(*list).await.unwrap();
                let mut positions: Vec<u32> = values.iter().map(|v| v.position).collect();
                positions.dedup();
                assert_eq!(positions.len(), values.len(), "{list}");
            }
        });
    }
}
