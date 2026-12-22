//! The menu bar icon and its native menu (#47). #86 adds the timer to it: its items go above « Ouvrir Harvey ».
//!
//! The menu is an [`Entry`] list like the app menu's, so one handler (`menu.rs`) runs the items of both.

use tauri::menu::Menu;
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Runtime};

use crate::menu::{self, Entry, RustAction};

const TRAY_ID: &str = "main";

static LAYOUT: [Entry; 4] = [
    Entry::Rust {
        id: "tray.open",
        label: "Ouvrir Harvey",
        accelerator: None,
        action: RustAction::OpenMain,
    },
    Entry::Rust {
        id: "tray.settings",
        label: "Réglages…",
        accelerator: None,
        action: RustAction::OpenSettings,
    },
    Entry::Separator,
    Entry::Rust {
        id: "tray.quit",
        label: "Quitter Harvey",
        accelerator: None,
        action: RustAction::Quit,
    },
];

/// The menu of the icon, in order.
pub fn layout() -> &'static [Entry] {
    &LAYOUT
}

/// Adds the icon to the menu bar.
pub fn install<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let tray_menu = Menu::new(app)?;
    for entry in layout() {
        tray_menu.append(menu::item(app, *entry)?.as_ref())?;
    }
    TrayIconBuilder::with_id(TRAY_ID)
        // The 2x file: the tray takes one image and shows it 18 pt high. Decoded at compile time.
        .icon(tauri::include_image!(
            "../../brand/icon/menubar/harvey-menubarTemplate@2x.png"
        ))
        .icon_as_template(true)
        .tooltip("Harvey")
        .menu(&tray_menu)
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Entry, RustAction, layout};

    #[test]
    fn the_menu_is_the_french_contract() {
        let entry = |id, label, action| Entry::Rust {
            id,
            label,
            accelerator: None,
            action,
        };
        assert_eq!(
            layout(),
            [
                entry("tray.open", "Ouvrir Harvey", RustAction::OpenMain),
                // The ellipsis character, not three dots.
                entry(
                    "tray.settings",
                    "Réglages\u{2026}",
                    RustAction::OpenSettings
                ),
                Entry::Separator,
                entry("tray.quit", "Quitter Harvey", RustAction::Quit),
            ]
        );
    }

    #[test]
    fn the_icon_is_the_retina_file() {
        let icon = tauri::include_image!("../../brand/icon/menubar/harvey-menubarTemplate@2x.png");
        assert_eq!((icon.width(), icon.height()), (36, 36));
    }
}
