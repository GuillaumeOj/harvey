//! The menu bar icon and its native menu (#47). #86 adds the timer to it: its items go above « Ouvrir Harvey ».
//!
//! The menu is an [`Entry`] list like the app menu's, so one handler (`menu.rs`) runs the items of both.

use tauri::image::Image;
use tauri::menu::Menu;
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Runtime};

use crate::menu::{self, Entry, RustAction};

const TRAY_ID: &str = "main";

/// `brand/icon/menubar/harvey-menubarTemplate@2x.png` as RGBA pixels, decoded by `build.rs`.
const ICON: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/tray-icon.rgba"));
const ICON_SIZE: u32 = 36;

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
        .icon(Image::new(ICON, ICON_SIZE, ICON_SIZE))
        .icon_as_template(true)
        .tooltip("Harvey")
        .menu(&tray_menu)
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Entry, ICON, ICON_SIZE, RustAction, layout};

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
    fn the_icon_is_a_black_template_with_a_shape() {
        let pixels: Vec<_> = ICON.as_chunks::<4>().0.iter().collect();
        assert_eq!(pixels.len(), (ICON_SIZE * ICON_SIZE) as usize);
        // macOS tints a template: only the alpha counts.
        assert!(pixels.iter().any(|p| p[3] == 255));
        assert!(pixels.iter().any(|p| p[3] == 0));
        assert!(pixels.iter().all(|p| p[3] == 0 || p[..3] == [0, 0, 0]));
    }
}
