# UX brief — settings registry (#37)

No visible UI in this issue. It delivers the mechanism (registry, storage, commands) and a data hook
(`useSetting` / `useUpdateSetting`). The Settings window and its sections are designed in #42 and the per-section
issues; they render defaults and enum options from the registry rather than repeating them in TypeScript.

Constraints the later designs inherit:

- A setting change is saved right away (no "Save" button needed at the data layer). The value refreshes in every
  open window: shared settings within ~1 s, device settings at once.
- Errors arrive as `AppError` with an i18n key (`settings.invalid_type`, validator keys such as a range error) and
  show the French copy from `ui/src/lib/errors.ts`.
- Device-only settings (window state, backup folder, Keychain references) are never shown as raw values in the UI.

No `ux` or `ui` task is planned for this issue.
