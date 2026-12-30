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
    /// ⌘F
    Filter,
    /// ⌃⌘S
    ToggleSidebar,
    /// ⌘/
    ShortcutsHelp,
}

/// Whether the database is in maintenance (a migration or a restore holds the lock). Same shape as the
/// `maintenance_status` result.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct MaintenanceState {
    pub active: bool,
}

/// The maintenance state changed. The payload is the new [`MaintenanceState`], flat (`{ active }`).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(transparent)]
pub struct MaintenanceChanged(pub MaintenanceState);

/// Written by hand, like [`EntityChanged`]'s.
impl tauri_specta::Event for MaintenanceChanged {
    const NAME: &'static str = "maintenance-changed";
}

/// Tells every window that maintenance started (`active`) or ended, and the main window that a `harvey://` target it
/// held can now be taken. A restore calls it (`restore.rs`).
pub fn notify_maintenance<R: tauri::Runtime>(app: &tauri::AppHandle<R>, active: bool) {
    use tauri::Manager;
    use tauri_specta::Event;
    let target_waits = app
        .state::<crate::navigator::Navigator>()
        .set_maintenance(active);
    if MaintenanceChanged(MaintenanceState { active })
        .emit(app)
        .is_err()
    {
        tracing::warn!(active, "maintenance_changed could not be emitted");
    }
    if target_waits {
        crate::navigator::emit_requested(app);
    }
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

/// Show this section: emitted to the settings window only, when `settings_window_open(section)` finds it already
/// open (a closed window reads `ui.settings_section` when it opens).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct SettingsNavigate {
    pub section: harvey_core::settings::SettingsSection,
}

/// Written by hand, like [`EntityChanged`]'s.
impl tauri_specta::Event for SettingsNavigate {
    const NAME: &'static str = "settings-navigate";
}

/// How far the running export is, in rows. Emitted to the settings window only. The first one (`done: 0`) says that the
/// export started; the end is the result of `export_all`, not an event.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct ExportProgress {
    pub done: u32,
    pub total: u32,
}

impl From<harvey_core::backup::export::ExportProgress> for ExportProgress {
    fn from(p: harvey_core::backup::export::ExportProgress) -> Self {
        let rows = |n: u64| u32::try_from(n).unwrap_or(u32::MAX);
        Self {
            done: rows(p.done),
            total: rows(p.total),
        }
    }
}

/// Written by hand, like [`EntityChanged`]'s.
impl tauri_specta::Event for ExportProgress {
    const NAME: &'static str = "export-progress";
}

/// A backup attempt ended, skipped ones included: read `backup_status` and `backup_list` again. To every window.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
pub struct BackupFinished {
    pub outcome: harvey_core::backup::BackupOutcome,
}

/// Written by hand, like [`EntityChanged`]'s.
impl tauri_specta::Event for BackupFinished {
    const NAME: &'static str = "backup-finished";
}

/// How far the running `backup_restore_prepare` is. Emitted to the settings window only. The end is the result of the
/// command, not an event.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, specta::Type)]
#[serde(transparent)]
pub struct BackupRestoreProgress(pub harvey_core::backup::restore::RestoreProgress);

/// Written by hand, like [`EntityChanged`]'s.
impl tauri_specta::Event for BackupRestoreProgress {
    const NAME: &'static str = "backup-restore-progress";
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tauri::Listener;

    use super::{
        BackupFinished, EntityChanged, EntitySource, ExportProgress, MaintenanceChanged,
        MaintenanceState, MenuAction, MenuActionKind, SettingsNavigate, notify_maintenance,
    };

    #[test]
    fn settings_navigate_carries_the_section() {
        let event = SettingsNavigate {
            section: harvey_core::settings::SettingsSection::General,
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({ "section": "general" })
        );
        assert_eq!(
            <SettingsNavigate as tauri_specta::Event>::NAME,
            "settings-navigate"
        );
    }

    /// The whole payload: no path, no folder name and no file name.
    #[test]
    fn backup_finished_carries_the_outcome_only() {
        use harvey_core::backup::{BackupFailure, BackupOutcome};
        for (outcome, want) in [
            (BackupOutcome::Ok, json!({ "kind": "ok" })),
            (
                BackupOutcome::SkippedNoChange,
                json!({ "kind": "skipped_no_change" }),
            ),
            (
                BackupOutcome::Failed {
                    key: BackupFailure::FolderUnreachable,
                },
                json!({ "kind": "failed", "key": "backup.folder_unreachable" }),
            ),
        ] {
            assert_eq!(
                serde_json::to_value(BackupFinished { outcome }).unwrap(),
                json!({ "outcome": want })
            );
        }
        assert_eq!(
            <BackupFinished as tauri_specta::Event>::NAME,
            "backup-finished"
        );
    }

    #[test]
    fn export_progress_counts_rows() {
        let event = ExportProgress::from(harvey_core::backup::export::ExportProgress {
            done: 3,
            total: u64::MAX,
        });
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({ "done": 3, "total": u32::MAX })
        );
        assert_eq!(
            <ExportProgress as tauri_specta::Event>::NAME,
            "export-progress"
        );
    }

    #[test]
    fn maintenance_changed_is_the_flat_state() {
        let event = MaintenanceChanged(MaintenanceState { active: true });
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({ "active": true })
        );
        assert_eq!(
            <MaintenanceChanged as tauri_specta::Event>::NAME,
            "maintenance-changed"
        );
    }

    #[test]
    fn notify_maintenance_emits_the_new_state() {
        let app = tauri::test::mock_app();
        tauri::Manager::manage(&app, crate::navigator::Navigator::default());
        tauri_specta::Builder::<tauri::test::MockRuntime>::new()
            .events(tauri_specta::collect_events![MaintenanceChanged])
            .mount_events(&app);
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = seen.clone();
        app.listen("maintenance-changed", move |event| {
            sink.lock().unwrap().push(event.payload().to_owned());
        });
        notify_maintenance(app.handle(), true);
        notify_maintenance(app.handle(), false);
        assert_eq!(
            *seen.lock().unwrap(),
            [r#"{"active":true}"#, r#"{"active":false}"#]
        );
    }

    #[test]
    fn menu_action_serializes_the_snake_case_kind() {
        for (action, text) in [
            (MenuActionKind::Search, "search"),
            (MenuActionKind::New, "new"),
            (MenuActionKind::TimerToggle, "timer_toggle"),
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
