//! Events the app emits to the webview. Payloads carry ids only, never field values (NFR-02).

use serde::{Deserialize, Serialize};

/// The `change_log.source` of a change: who made it.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash, specta::Type)]
#[serde(rename_all = "lowercase")]
pub enum EntitySource {
    App,
    Mcp,
    Widget,
}

impl EntitySource {
    /// Parses a `change_log.source` value (`ck_change_log_source`: `app`, `mcp` or `widget`).
    pub fn parse(source: &str) -> Option<Self> {
        match source {
            "app" => Some(Self::App),
            "mcp" => Some(Self::Mcp),
            "widget" => Some(Self::Widget),
            _ => None,
        }
    }
}

/// Rows of `change_log` were written. One event per `(entity, source)` group of a poll, or one wildcard
/// (`entity` `"*"`, `ids` empty) meaning "anything may have changed: refetch everything".
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, specta::Type)]
pub struct EntityChanged {
    /// The `change_log.entity` name (`"person"`, `"matter"`, …), or `"*"` for a wildcard.
    pub entity: String,
    /// The unique `change_log.entity_id` values of the group, in first-seen order. Empty for a wildcard.
    pub ids: Vec<String>,
    pub source: EntitySource,
}

impl EntityChanged {
    /// The `entity` of a wildcard event.
    pub const WILDCARD: &'static str = "*";

    /// A wildcard event: refetch everything.
    pub fn wildcard(source: EntitySource) -> Self {
        Self {
            entity: Self::WILDCARD.to_owned(),
            ids: Vec::new(),
            source,
        }
    }

    pub fn is_wildcard(&self) -> bool {
        self.entity == Self::WILDCARD
    }
}

/// What `#[derive(tauri_specta::Event)]` generates (the struct name in kebab case). Written by hand: the derive needs
/// tauri-specta's `derive` feature, which adds a proc-macro crate for this one constant.
impl tauri_specta::Event for EntityChanged {
    const NAME: &'static str = "entity-changed";
}

/// What a custom item of the native menu asks the webview to do (`menu.rs` maps each item id to one).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum MenuActionKind {
    /// ⌘K
    Search,
    /// ⌘N
    New,
    /// ⌘T
    TimerToggle,
    /// ⌘,
    Settings,
    /// ⌘F
    Filter,
    /// ⌃⌘S
    ToggleSidebar,
    /// ⌘/
    ShortcutsHelp,
}

/// A custom native menu item was chosen (click or accelerator). Emitted to the `main` window only.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct MenuAction {
    pub action: MenuActionKind,
}

/// Written by hand, like [`EntityChanged`]'s.
impl tauri_specta::Event for MenuAction {
    const NAME: &'static str = "menu-action";
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{EntityChanged, EntitySource, MenuAction, MenuActionKind};

    #[test]
    fn menu_action_serializes_the_snake_case_kind() {
        for (action, text) in [
            (MenuActionKind::Search, "search"),
            (MenuActionKind::New, "new"),
            (MenuActionKind::TimerToggle, "timer_toggle"),
            (MenuActionKind::Settings, "settings"),
            (MenuActionKind::Filter, "filter"),
            (MenuActionKind::ToggleSidebar, "toggle_sidebar"),
            (MenuActionKind::ShortcutsHelp, "shortcuts_help"),
        ] {
            assert_eq!(
                serde_json::to_value(MenuAction { action }).unwrap(),
                json!({ "action": text })
            );
        }
    }

    #[test]
    fn serializes_ids_only() {
        let event = EntityChanged {
            entity: "person".into(),
            ids: vec!["a".into(), "b".into()],
            source: EntitySource::Mcp,
        };
        assert_eq!(
            serde_json::to_value(&event).unwrap(),
            json!({ "entity": "person", "ids": ["a", "b"], "source": "mcp" })
        );
        assert!(!event.is_wildcard());
    }

    #[test]
    fn wildcard_has_no_ids() {
        let event = EntityChanged::wildcard(EntitySource::App);
        assert_eq!(
            serde_json::to_value(&event).unwrap(),
            json!({ "entity": "*", "ids": [], "source": "app" })
        );
        assert!(event.is_wildcard());
    }

    #[test]
    fn parses_the_change_log_sources() {
        for source in [EntitySource::App, EntitySource::Mcp, EntitySource::Widget] {
            let text = serde_json::to_value(source).unwrap();
            assert_eq!(EntitySource::parse(text.as_str().unwrap()), Some(source));
        }
        assert_eq!(EntitySource::parse("App"), None);
        assert_eq!(EntitySource::parse(""), None);
    }
}
