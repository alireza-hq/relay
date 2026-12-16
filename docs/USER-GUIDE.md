# Using Relay

## Open a session

Double-click a saved host to connect. Open **Quick connect** in the sidebar or the command palette to connect without saving. The plus button starts the default local shell. Its dropdown lists PowerShell, Command Prompt, and installed WSL distributions.

Use the host context menu to edit, duplicate, delete, or favorite saved connections. Drag hosts or folders onto a folder to organize them. Drop onto **Saved hosts** to move an item to the top level. Deleting a folder moves its contents one level up.

For agent authentication, load the key into the Windows OpenSSH agent and choose **SSH agent**. Choose **Private key** to select a key file and optionally enter its passphrase. **Test connection** verifies the host and authenticates without opening a remote shell. Relay can use the user’s OpenSSH `~/.ssh/known_hosts` file for hosts without a Relay pin. Verify the SHA-256 host fingerprint independently before trusting a new host. If a changed fingerprint is expected and verified, remove the old pin under **Settings → Trusted hosts**, or update the applicable entry in OpenSSH’s `known_hosts`.

## Panes and restoration

Use the tab context menu or the command palette to split vertically for side-by-side panes or horizontally for stacked panes. Select a saved host or local shell to open in the new pane. Repeat within a split to nest it. Drag a divider, or focus it and use its arrow keys. Click a pane or move focus with the pane shortcuts. The pane header has maximize, restore, and close controls. Closing a pane ends its session. Each tab keeps its own layout.

Relay remembers tab order, tab names, panes, active selection, window geometry, and sidebar preferences. Restored panes start disconnected and require an explicit reconnect. **Reconnect all saved sessions** in the command palette targets disconnected saved SSH panes. Start restored local panes individually. A restored quick connection opens a blank Quick connect dialog. Startup commands and working-directory overrides are skipped on reconnect. Startup commands require a POSIX-compatible remote shell for fresh SSH sessions.

## Snippets

Open **Snippets** to create, search, favorite, edit, duplicate, and delete commands. Global snippets appear in every command palette, server snippets in that saved connection, and folder snippets in that folder and its descendants. The manager shows all scopes.

**Insert** sends input without submitting the command. Multiline or tab-containing input uses bracketed paste when the shell supports it. Otherwise Relay keeps the text in a draft inside the active pane. The draft can be edited, copied, explicitly executed, or dismissed. **Execute** submits the snippet to one active terminal, with confirmation enabled by default for multiline commands. Review commands before execution, especially those from imported backups. Relay does not execute snippets during startup or reconnect.

## Shortcuts and appearance

| Action | Default |
| --- | --- |
| Command palette | Ctrl+K |
| New local tab | Ctrl+Shift+T |
| Close tab | Ctrl+Shift+W |
| Next or previous tab | Ctrl+Tab / Ctrl+Shift+Tab |
| Split vertically or horizontally | Ctrl+Shift+D / Ctrl+Shift+H |
| Next or previous pane | Ctrl+Shift+Right / Ctrl+Shift+Left |
| Maximize or restore pane | Ctrl+Shift+M |
| Close pane | Ctrl+Shift+Q |
| Reconnect pane | Ctrl+Shift+R |
| Manage snippets | Ctrl+Shift+J |
| Toggle sidebar | Ctrl+Shift+B |
| Settings | Ctrl+, |
| Terminal copy, paste, and find | Ctrl+C with a selection or Ctrl+Shift+C / Ctrl+Shift+V or right-click / Ctrl+Shift+F |

In **Settings → Shortcuts**, select a binding, press the new chord, and save. Clear a binding to send those keys to the terminal. The Ctrl+K default takes precedence over the same shell chord. Relay displays conflicts and keeps terminal copy, paste, and find reserved.

Ctrl+C interrupts the running command when there is no selection. Shift+right-click opens the terminal context menu. **Settings → Terminal** also lets you choose the context menu as the right-click action.

In **Settings → Terminal**, choose **Read Windows Terminal settings**, choose a detected profile, and import it into the settings draft. Relay reads settings and installed font names. Windows Terminal sizes are converted from points to CSS pixels. Adjust weight, line height, and letter spacing under **Font weight and spacing**. Save named appearance presets under **Relay terminal profiles**. Local PowerShell uses its normal startup profile and remote shells provide their own prompts.

## Backups and upgrades

Use **Settings → Backups** to choose export sections. Including stored credentials is optional and requires selecting saved connections. Keep the backup password and backup file safe. A password of 12 or more characters is required. Private key files must be transferred separately and the associated paths may need updating. Host trust still requires approval on a new installation.

To import, enter the backup password and choose the file. The preview shows section counts and merge duplicates. **Merge** keeps existing duplicates and can supply missing credentials for matching connections. **Replace** overwrites the included sections. Importing connections or workspace layout closes active terminal sessions. Standalone layout and snippet backups reconnect references by ID where the destination already has the referenced records. Missing session references become quick-connect placeholders, and missing snippet scopes become global.

The Windows installer uses the same application identity and data directory as Phase 1. Quit Relay before installing an upgrade and keep an encrypted backup if you want to migrate the workspace to another machine.
