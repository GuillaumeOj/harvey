// How the `e2e` build hands its config to tauri-build and `generate_context!` (both merge the `TAURI_CONFIG` env
// var over `tauri.conf.json`). `build.rs` includes this file (plain `serde_json`, no `crate::` paths, no inner doc
// comment); the lib compiles it for its tests only.

/// RFC 7396 JSON merge patch: the merge Tauri applies to `TAURI_CONFIG` (`json_patch::merge`). Objects merge key by
/// key, `null` removes a key, anything else (arrays included) replaces.
pub fn merge_patch(target: &mut serde_json::Value, patch: &serde_json::Value) {
    let serde_json::Value::Object(patch) = patch else {
        *target = patch.clone();
        return;
    };
    if !target.is_object() {
        *target = serde_json::Value::Object(serde_json::Map::new());
    }
    if let serde_json::Value::Object(target) = target {
        for (key, value) in patch {
            if value.is_null() {
                target.remove(key);
            } else {
                merge_patch(
                    target.entry(key.clone()).or_insert(serde_json::Value::Null),
                    value,
                );
            }
        }
    }
}

/// The inline config of the e2e build: the `tauri.e2e.conf.json` overlay, then a `TAURI_CONFIG` given from outside
/// (it wins, as it does for Tauri, and the identifier guard then judges the result), then, when `ui/dist-e2e` is not
/// built, `build.frontendDist` pointing at a placeholder page so `--all-features` checks compile anywhere.
pub fn e2e_inline_config(
    overlay: &serde_json::Value,
    external: Option<&serde_json::Value>,
    placeholder_dist: Option<&str>,
) -> serde_json::Value {
    let mut inline = overlay.clone();
    if let Some(external) = external {
        merge_patch(&mut inline, external);
    }
    if let Some(dist) = placeholder_dist {
        merge_patch(
            &mut inline,
            &serde_json::json!({ "build": { "frontendDist": dist } }),
        );
    }
    inline
}

/// The identifier Tauri ends up with: `tauri.conf.json` merged with the inline config.
pub fn effective_identifier(
    base: &serde_json::Value,
    inline: &serde_json::Value,
) -> Option<String> {
    let mut config = base.clone();
    merge_patch(&mut config, inline);
    config.get("identifier")?.as_str().map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::e2e_guard::E2E_IDENTIFIER;

    fn read(name: &str) -> serde_json::Value {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn merge_patch_follows_rfc_7396() {
        let mut target = json!({ "a": { "b": 1, "c": 2 }, "list": [1, 2], "gone": true });
        merge_patch(
            &mut target,
            &json!({ "a": { "b": 3 }, "list": [9], "gone": null, "new": "x" }),
        );
        assert_eq!(
            target,
            json!({ "a": { "b": 3, "c": 2 }, "list": [9], "new": "x" })
        );
    }

    #[test]
    fn the_overlay_is_the_e2e_identity() {
        let overlay = read("tauri.e2e.conf.json");
        let inline = e2e_inline_config(&overlay, None, None);
        assert_eq!(
            effective_identifier(&read("tauri.conf.json"), &inline).as_deref(),
            Some(E2E_IDENTIFIER)
        );
        assert_eq!(overlay["productName"], "Harvey E2E");
        let windows = overlay["app"]["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 2);
        assert_eq!(windows[0]["label"], crate::MAIN_WINDOW);
        assert_eq!(windows[1]["label"], crate::settings_window::SETTINGS_WINDOW);
        assert_eq!(windows[1]["url"], "settings.html");
        assert_eq!(
            windows[0]["title"], "Harvey",
            "the smoke spec asserts this title"
        );
        assert_eq!(windows[0]["incognito"], true);
        assert_eq!(
            windows[0]["create"], false,
            "run() builds the main window itself"
        );
    }

    /// The dev and e2e overlays replace `app.windows` (arrays are replaced by a merge patch), so each must repeat the
    /// shell options of the main window, or that build would lose the overlay title bar and the vibrancy.
    #[test]
    fn every_config_gives_the_main_window_the_same_shell_options() {
        const SHELL_KEYS: [&str; 5] = [
            "titleBarStyle",
            "hiddenTitle",
            "trafficLightPosition",
            "transparent",
            "windowEffects",
        ];
        let main = |name: &str| {
            read(name)["app"]["windows"]
                .as_array()
                .unwrap()
                .iter()
                .find(|w| w["label"] == crate::MAIN_WINDOW)
                .unwrap()
                .clone()
        };
        let base = main("tauri.conf.json");
        assert_eq!(base["titleBarStyle"], "Overlay");
        assert_eq!(base["hiddenTitle"], true);
        assert_eq!(base["transparent"], true);
        assert_eq!(base["windowEffects"]["effects"], json!(["sidebar"]));
        assert_eq!(base["windowEffects"]["state"], "followsWindowActiveState");
        for name in [
            "tauri.dev.conf.json",
            "tauri.e2e.conf.json",
            "tauri.spike.conf.json",
        ] {
            let overlay = main(name);
            for key in SHELL_KEYS {
                assert_eq!(overlay[key], base[key], "{name}: {key}");
            }
        }
        // The overlays do not redefine `app.macOSPrivateApi`, so the base value stays effective in every merge.
        assert_eq!(read("tauri.conf.json")["app"]["macOSPrivateApi"], true);
        for name in ["tauri.dev.conf.json", "tauri.e2e.conf.json"] {
            assert!(read(name)["app"].get("macOSPrivateApi").is_none(), "{name}");
        }
    }

    #[test]
    fn an_outside_identifier_wins_so_the_guard_sees_it() {
        let inline = e2e_inline_config(
            &read("tauri.e2e.conf.json"),
            Some(&json!({ "identifier": "com.harvey" })),
            None,
        );
        assert_eq!(
            effective_identifier(&read("tauri.conf.json"), &inline).as_deref(),
            Some("com.harvey")
        );
    }

    #[test]
    fn the_overlay_embeds_the_e2e_ui_build() {
        let overlay = read("tauri.e2e.conf.json");
        assert_eq!(overlay["build"]["frontendDist"], "../../ui/dist-e2e");
        // No placeholder needed: the overlay's own path stays.
        let inline = e2e_inline_config(&overlay, None, None);
        assert_eq!(inline["build"]["frontendDist"], "../../ui/dist-e2e");
    }

    #[test]
    fn the_placeholder_replaces_the_frontend_dist_only() {
        let inline =
            e2e_inline_config(&read("tauri.e2e.conf.json"), None, Some("/tmp/placeholder"));
        assert_eq!(
            inline["build"],
            json!({ "frontendDist": "/tmp/placeholder" })
        );
        assert_eq!(inline["identifier"], E2E_IDENTIFIER);
    }
}
