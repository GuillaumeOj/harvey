//! The French native menu bar (macOS), replacing Tauri's default. Built from a pure item list ([`layout`]) so a unit
//! test pins the labels, accelerators and action mapping without a running app. Custom items emit
//! [`MenuAction`](crate::events::MenuAction) to the main window; the Édition items are predefined, so copy and paste
//! keep working in the webview.

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Runtime};
use tauri_specta::Event;

use crate::events::{MenuAction, MenuActionKind};
use crate::{MAIN_WINDOW, settings_window};

/// A system-provided item (native behaviour), with its French text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Native {
    About,
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Quit,
    CloseWindow,
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Fullscreen,
    Minimize,
    Zoom,
    BringAllToFront,
}

/// What a Rust-handled item does. It never reaches the webview, so it works whichever window has focus.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RustAction {
    /// ⌘, : open or focus the settings window.
    OpenSettings,
}

/// One row of a menu.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entry {
    Separator,
    /// A system item. The text is French; the accelerator is the system's own.
    Native(Native, &'static str),
    /// An item the Rust menu handler runs itself.
    Rust {
        id: &'static str,
        label: &'static str,
        accelerator: &'static str,
        action: RustAction,
    },
    /// An item that emits `menu_action`. `id` is the Tauri menu id.
    Custom {
        id: &'static str,
        label: &'static str,
        accelerator: &'static str,
        action: MenuActionKind,
    },
}

/// A top-level menu.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Menus {
    pub label: &'static str,
    pub entries: &'static [Entry],
}

const fn custom(
    id: &'static str,
    label: &'static str,
    accelerator: &'static str,
    action: MenuActionKind,
) -> Entry {
    Entry::Custom {
        id,
        label,
        accelerator,
        action,
    }
}

use Entry::{Native as N, Separator as Sep};

/// The menu bar, in order (`design/shell-ux.md` §8).
pub fn layout() -> &'static [Menus] {
    &LAYOUT
}

static LAYOUT: [Menus; 6] = [
    Menus {
        label: "Harvey",
        entries: &[
            N(Native::About, "À propos de Harvey"),
            Sep,
            Entry::Rust {
                id: "settings",
                label: "Réglages…",
                accelerator: "CmdOrCtrl+,",
                action: RustAction::OpenSettings,
            },
            Sep,
            N(Native::Services, "Services"),
            Sep,
            N(Native::Hide, "Masquer Harvey"),
            N(Native::HideOthers, "Masquer les autres"),
            N(Native::ShowAll, "Tout afficher"),
            Sep,
            N(Native::Quit, "Quitter Harvey"),
        ],
    },
    Menus {
        label: "Fichier",
        entries: &[
            custom("new", "Nouveau…", "CmdOrCtrl+N", MenuActionKind::New),
            custom(
                "search",
                "Rechercher dans Harvey…",
                "CmdOrCtrl+K",
                MenuActionKind::Search,
            ),
            Sep,
            custom(
                "timer_toggle",
                "Démarrer ou arrêter le chrono",
                "CmdOrCtrl+T",
                MenuActionKind::TimerToggle,
            ),
            Sep,
            N(Native::CloseWindow, "Fermer la fenêtre"),
        ],
    },
    Menus {
        label: "Édition",
        entries: &[
            N(Native::Undo, "Annuler"),
            N(Native::Redo, "Rétablir"),
            Sep,
            N(Native::Cut, "Couper"),
            N(Native::Copy, "Copier"),
            N(Native::Paste, "Coller"),
            N(Native::SelectAll, "Tout sélectionner"),
            Sep,
            custom("filter", "Filtrer…", "CmdOrCtrl+F", MenuActionKind::Filter),
        ],
    },
    Menus {
        label: "Présentation",
        entries: &[
            custom(
                "toggle_sidebar",
                "Afficher ou masquer la barre latérale",
                "Ctrl+CmdOrCtrl+S",
                MenuActionKind::ToggleSidebar,
            ),
            Sep,
            N(Native::Fullscreen, "Plein écran"),
        ],
    },
    Menus {
        label: "Fenêtre",
        entries: &[
            N(Native::Minimize, "Réduire"),
            N(Native::Zoom, "Zoom"),
            Sep,
            N(Native::BringAllToFront, "Tout ramener au premier plan"),
        ],
    },
    Menus {
        label: "Aide",
        entries: &[custom(
            "shortcuts_help",
            "Raccourcis clavier",
            "CmdOrCtrl+/",
            MenuActionKind::ShortcutsHelp,
        )],
    },
];

/// The action of a menu item id, `None` for a system item.
pub fn action_for(id: &str) -> Option<MenuActionKind> {
    layout()
        .iter()
        .flat_map(|menu| menu.entries)
        .find_map(|entry| match entry {
            Entry::Custom {
                id: item, action, ..
            } if *item == id => Some(*action),
            _ => None,
        })
}

/// The Rust action of a menu item id, `None` for any other item.
pub fn rust_action_for(id: &str) -> Option<RustAction> {
    layout()
        .iter()
        .flat_map(|menu| menu.entries)
        .find_map(|entry| match entry {
            Entry::Rust {
                id: item, action, ..
            } if *item == id => Some(*action),
            _ => None,
        })
}

fn native<R: Runtime>(
    app: &AppHandle<R>,
    kind: Native,
    text: &str,
) -> tauri::Result<PredefinedMenuItem<R>> {
    let text = Some(text);
    match kind {
        Native::About => PredefinedMenuItem::about(
            app,
            text,
            Some(AboutMetadata {
                name: Some("Harvey".into()),
                ..Default::default()
            }),
        ),
        Native::Services => PredefinedMenuItem::services(app, text),
        Native::Hide => PredefinedMenuItem::hide(app, text),
        Native::HideOthers => PredefinedMenuItem::hide_others(app, text),
        Native::ShowAll => PredefinedMenuItem::show_all(app, text),
        Native::Quit => PredefinedMenuItem::quit(app, text),
        Native::CloseWindow => PredefinedMenuItem::close_window(app, text),
        Native::Undo => PredefinedMenuItem::undo(app, text),
        Native::Redo => PredefinedMenuItem::redo(app, text),
        Native::Cut => PredefinedMenuItem::cut(app, text),
        Native::Copy => PredefinedMenuItem::copy(app, text),
        Native::Paste => PredefinedMenuItem::paste(app, text),
        Native::SelectAll => PredefinedMenuItem::select_all(app, text),
        Native::Fullscreen => PredefinedMenuItem::fullscreen(app, text),
        Native::Minimize => PredefinedMenuItem::minimize(app, text),
        Native::Zoom => PredefinedMenuItem::maximize(app, text),
        Native::BringAllToFront => PredefinedMenuItem::bring_all_to_front(app, text),
    }
}

/// Builds the menu bar from [`layout`].
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::new(app)?;
    for spec in layout() {
        let submenu: Submenu<R> = SubmenuBuilder::new(app, spec.label).build()?;
        for entry in spec.entries {
            match *entry {
                Entry::Separator => submenu.append(&PredefinedMenuItem::separator(app)?)?,
                Entry::Native(kind, text) => submenu.append(&native(app, kind, text)?)?,
                Entry::Custom {
                    id,
                    label,
                    accelerator,
                    ..
                }
                | Entry::Rust {
                    id,
                    label,
                    accelerator,
                    ..
                } => {
                    submenu.append(&MenuItem::with_id(app, id, label, true, Some(accelerator))?)?;
                }
            }
        }
        menu.append(&submenu)?;
        // The labels are French, so macOS cannot recognise these two menus by title: tell it which they are
        // (window-switching items in Fenêtre, the search field in Aide), as Tauri's default menu does.
        #[cfg(target_os = "macos")]
        match spec.label {
            "Fenêtre" => submenu.set_as_windows_menu_for_nsapp()?,
            "Aide" => submenu.set_as_help_menu_for_nsapp()?,
            _ => {}
        }
    }
    Ok(menu)
}

/// Installs the menu bar. Rust items run here; the other custom items go to the main window as `menu_action`.
pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    app.set_menu(build(app)?)?;
    app.on_menu_event(|app, event| {
        match rust_action_for(event.id().as_ref()) {
            Some(RustAction::OpenSettings) => settings_window::spawn_open(app.clone()),
            None => {}
        }
        let Some(action) = action_for(event.id().as_ref()) else {
            return;
        };
        let event = MenuAction { action };
        if event.emit_to(app, MAIN_WINDOW).is_err() {
            tracing::warn!(?action, "menu_action could not be emitted");
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn customs() -> Vec<(&'static str, &'static str, &'static str, MenuActionKind)> {
        layout()
            .iter()
            .flat_map(|menu| menu.entries)
            .filter_map(|entry| match *entry {
                Entry::Custom {
                    id,
                    label,
                    accelerator,
                    action,
                } => Some((id, label, accelerator, action)),
                _ => None,
            })
            .collect()
    }

    fn rust_items() -> Vec<(&'static str, &'static str, &'static str, RustAction)> {
        layout()
            .iter()
            .flat_map(|menu| menu.entries)
            .filter_map(|entry| match *entry {
                Entry::Rust {
                    id,
                    label,
                    accelerator,
                    action,
                } => Some((id, label, accelerator, action)),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn settings_is_handled_in_rust_and_never_sent_to_the_webview() {
        assert_eq!(rust_action_for("settings"), Some(RustAction::OpenSettings));
        assert_eq!(action_for("settings"), None);
        assert_eq!(rust_action_for("new"), None);
        assert_eq!(rust_action_for("quit"), None);
        // It sits in the Harvey menu, right after « À propos ».
        let harvey = layout()[0];
        assert!(matches!(
            harvey.entries[2],
            Entry::Rust { id: "settings", .. }
        ));
    }

    #[test]
    fn the_menu_bar_is_the_french_contract() {
        let labels: Vec<_> = layout().iter().map(|m| m.label).collect();
        assert_eq!(
            labels,
            [
                "Harvey",
                "Fichier",
                "Édition",
                "Présentation",
                "Fenêtre",
                "Aide"
            ]
        );
        assert_eq!(
            rust_items(),
            [(
                "settings",
                "Réglages…",
                "CmdOrCtrl+,",
                RustAction::OpenSettings
            )]
        );
        assert_eq!(
            customs(),
            [
                ("new", "Nouveau…", "CmdOrCtrl+N", MenuActionKind::New),
                (
                    "search",
                    "Rechercher dans Harvey…",
                    "CmdOrCtrl+K",
                    MenuActionKind::Search
                ),
                (
                    "timer_toggle",
                    "Démarrer ou arrêter le chrono",
                    "CmdOrCtrl+T",
                    MenuActionKind::TimerToggle
                ),
                ("filter", "Filtrer…", "CmdOrCtrl+F", MenuActionKind::Filter),
                (
                    "toggle_sidebar",
                    "Afficher ou masquer la barre latérale",
                    "Ctrl+CmdOrCtrl+S",
                    MenuActionKind::ToggleSidebar
                ),
                (
                    "shortcuts_help",
                    "Raccourcis clavier",
                    "CmdOrCtrl+/",
                    MenuActionKind::ShortcutsHelp
                ),
            ]
        );
    }

    #[test]
    fn the_edit_menu_keeps_the_native_clipboard_items_in_french() {
        let edit = layout()[2];
        let natives: Vec<_> = edit
            .entries
            .iter()
            .filter_map(|e| match e {
                Entry::Native(kind, text) => Some((*kind, *text)),
                _ => None,
            })
            .collect();
        assert_eq!(
            natives,
            [
                (Native::Undo, "Annuler"),
                (Native::Redo, "Rétablir"),
                (Native::Cut, "Couper"),
                (Native::Copy, "Copier"),
                (Native::Paste, "Coller"),
                (Native::SelectAll, "Tout sélectionner"),
            ]
        );
    }

    #[test]
    fn every_action_has_exactly_one_item_and_ids_are_unique() {
        let items = customs();
        for (id, _, _, action) in &items {
            assert_eq!(action_for(id), Some(*action));
        }
        let mut ids: Vec<_> = items
            .iter()
            .map(|i| i.0)
            .chain(rust_items().into_iter().map(|r| r.0))
            .collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), 7);
        assert_eq!(action_for("quit"), None);
        assert_eq!(action_for(""), None);
    }

    #[test]
    fn customs_use_the_ellipsis_character() {
        let labels = customs()
            .into_iter()
            .map(|c| c.1)
            .chain(rust_items().into_iter().map(|r| r.1));
        for label in labels {
            assert!(!label.contains("..."), "{label}");
        }
    }
}
