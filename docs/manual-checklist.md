# Manual checklist

What no automated test reaches (SPEC §11, « Manual »): run it on a real Mac before a release, and the sections a change
touches before its pull request is merged. Use a bundled production build in `/Applications` (the login item is
unavailable elsewhere), on macOS 14 and on the latest macOS.

## Login item

- [ ] First launch: Harvey appears in System Settings › General › Login Items, and Réglages › Démarrage shows the switch
  on.
- [ ] Restart the Mac: Harvey opens at login.
- [ ] Turn the switch off: Harvey leaves System Settings › General › Login Items. Relaunch Harvey: it stays off.
- [ ] Turn it on, then turn Harvey off in System Settings: Réglages › Démarrage shows that macOS waits for approval, its
  button opens the right System Settings pane, and the section updates when you come back after allowing it.
- [ ] A copy run from outside `/Applications`: the switch is disabled and says why.

## Menu bar

- [ ] The icon is sharp and legible on a light and on a dark menu bar, and while its menu is open.
- [ ] The menu reads « Ouvrir Harvey », « Réglages… », separator, « Quitter Harvey », and each item works with the main
  window visible, hidden, minimised, and with Réglages open.
- [ ] Close the main window (red button, then ⌘W): it disappears at once, the icon and the Dock icon stay.
- [ ] A Dock click and « Ouvrir Harvey » each bring it back as it was (page, text being typed).
- [ ] With the main window hidden, ⌘N, ⌘K and ⌘T show it and act.
- [ ] Close it in full screen: Harvey leaves full screen, then hides. No black Space is left. The same with ⌘W
  pressed twice in a row.
- [ ] In focus mode in full screen, leave focus mode and press ⌘W at once: same result.
- [ ] Hide Harvey with ⌘H, then « Ouvrir Harvey » in the menu bar menu: the window comes back in front.
- [ ] The same with « Réglages… », with Réglages open and with it closed: the settings window comes in front.
- [ ] Close Réglages with the main window hidden: Harvey keeps running.
- [ ] Startup failure (for example a database from a newer version) with Réglages open: closing the main window quits, and
  Harvey can be launched again.

## Quitting

Do each step for all four: ⌘Q, « Quitter Harvey » in the menu bar menu, Dock › Quitter, and logging out from the Apple
menu.

- [ ] Type in an editor and quit within a second. Relaunch: the text is there.
- [ ] The same with the main window closed first. For the logout, also after it stayed hidden for 10 minutes.
- [ ] No Harvey process is left (Activity Monitor), and no crash report.

And:

- [ ] Logging out ends the session without a message that Harvey interrupted it.
- [ ] ⌘Q, then log out at once: the logout completes.
- [ ] Restart the Mac with Harvey open: it restarts without a message.
- [ ] When a change touches the quit sequence or an on-quit hook: on a throwaway local build, register a hook that sleeps
  9 seconds and then writes a file. After Dock › Quitter and after a logout the file exists and the logout completed. A
  second ⌘Q while the hook runs quits at once. Never commit that hook.
