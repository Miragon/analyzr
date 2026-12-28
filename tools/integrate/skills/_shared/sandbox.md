`failIfUnavailable` true keeps Claude Code from starting without its sandbox, where it would run
every command unprotected; its message names what is missing (on Linux `bubblewrap`, `socat`).
`excludedCommands` names the only commands that leave the sandbox. Claude Code compares each
pattern with the command as typed, quotes included, so every script stands there in both
spellings. Write the patterns exactly so, with `<S>` as SCRIPTS' absolute path without `..`,
never with a `*` before the script's name, and never one for all of `analyzr.mjs`,
`normalize-bpmn.mjs` or `analyzr-convert.mjs`. The paths, those in `ask` too, hold the plugin's
version: after an update they match nothing until you replace them, so offer it. „No sandbox“ in
`/sandbox` is no pause: it stays switched off for good (`"enabled": false` in
`.claude/settings.local.json`); never suggest it. Never test the key or a locked folder with a
command of your own (`cat`, `stat`, `test -r`, which calls a locked file readable). All this guards
against mistakes; it is no wall.

If every command fails with `apply-seccomp: …` (Ubuntu's AppArmor), ask and end the turn: „Auf
diesem Ubuntu startet die Sandbox nur, wenn Befehle darin alle Unix-Sockets erreichen dürfen,
auch den von Docker. Wer Docker steuern darf, kommt darüber an den Owner-Key und an die
Transkripte. Die Sperre hilft dann gegen Versehen, nicht gegen einen Befehl, der gezielt
hinauswill. Soll ich `allowAllUnixSockets` eintragen?“ After a „ja“, add
`"network": { "allowAllUnixSockets": true }` to `sandbox`. After a „nein“, remove the `sandbox`
block, replace the two script rules in `permissions.ask` with `Bash` (every other entry stays) and
say: „Ohne Sandbox schützt nur deine Freigabe: Claude Code fragt ab jetzt vor jedem Befehl. Gib
keinen frei, der den ganzen Workspace durchsucht.“
