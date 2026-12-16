# Using Relay

## Open a session

Double-click a saved host to connect. Open **Quick connect** in the sidebar or the command palette to connect without saving. The plus button starts the default local shell. Its dropdown lists PowerShell, Command Prompt, and installed WSL distributions.

Use the host context menu to edit, duplicate, delete, or favorite saved connections. In **Manual order**, drag onto a row’s top or bottom edge to insert before or after it. Drop onto the center of a folder to move inside it. Holding over a collapsed folder opens it. Drop onto **Saved hosts** to append at the top level. Use the sort button next to **Connections** to switch to **Alphabetical order**. Returning to manual mode restores your saved order. Choose a folder icon color when creating or editing a folder, or use **Folder color…** in its context menu. Deleting a folder moves its contents one level up.

For agent authentication, load the key into the Windows OpenSSH agent and choose **SSH agent**. Choose **Private key** to select a key file and optionally enter its passphrase. **Test connection** verifies the host and authenticates without opening a remote shell. Relay can use the user’s OpenSSH `~/.ssh/known_hosts` file for hosts without a Relay pin. Verify the SHA-256 host fingerprint independently before trusting a new host. If a changed fingerprint is expected and verified, remove the old pin under **Settings → Trusted hosts**, or update the applicable entry in OpenSSH’s `known_hosts`.

## Network equipment and serial consoles

Under **Advanced options → SSH compatibility**, **OpenSSH config (default)** uses the effective configuration for the entered host, including host aliases, the default username when the profile field is blank, and negotiation settings. The profile’s port and any entered username take precedence. **OpenSSH algorithm defaults** uses the client’s built-in algorithm selection. **Legacy Cisco** adds `diffie-hellman-group14-sha1`, `ssh-rsa`, and `hmac-sha1` for one connection. **Custom** accepts OpenSSH algorithm lists, including `+` to append, `-` to remove, and `^` to prioritize. Empty fields inherit OpenSSH configuration. Use the same hostname or alias that you use with `ssh.exe`. Verify any new fingerprint through a trusted channel. Relay supports direct connections and keeps host trust, authentication, and remote startup under Relay’s controls.

**Device type** changes the library icon. Switches, routers, firewalls, and other devices use an interactive SSH CLI by default. Relay opens the device’s CLI directly and lets it handle prompts, pagination, ANSI output, and window size. In **Advanced options**, select **Interactive CLI only** for any profile that should open directly or **POSIX startup options** for a device that supports a POSIX shell. Choose **Keyboard-interactive** if the server prompts for a password, passcode, or multiple answers. Answer the prompts in the terminal. Relay does not save these answers or automatically retry these sessions. Open the saved connection to test this authentication mode.

To save a COM port, choose **New connection → Connection type → Serial console**. Enter a detected Windows port or type its COM name. Match the device’s line settings. Relay defaults to 9600 baud, 8 data bits, no parity, 1 stop bit, and no flow control. Select RTS/CTS or XON/XOFF when required. Double-click the profile or select it when opening a split. Use **Disconnect** or close the pane to release the port. Windows allows one owner at a time, so free the port in other applications before opening it. Backed-up profiles may require a different COM name after moving to another machine.

## Panes and restoration

Use the tab context menu or the command palette to split vertically for side-by-side panes or horizontally for stacked panes. Select a saved host or local shell to open in the new pane. Repeat within a split to nest it. Drag a divider, or focus it and use its arrow keys. Click a pane or move focus with the pane shortcuts. The pane header has maximize, restore, and close controls. Closing a pane ends its session. Each tab keeps its own layout.

Relay remembers tab order, tab names, panes, active selection, window geometry, and sidebar preferences. Restored panes start disconnected and require an explicit reconnect. **Reconnect all saved sessions** in the command palette targets disconnected saved SSH and serial panes. Start restored local panes individually. A restored quick connection opens a blank Quick connect dialog. Startup commands and working-directory overrides are skipped on reconnect. Startup commands require a POSIX-compatible remote shell for fresh SSH sessions.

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
| Clear terminal | Ctrl+Shift+L |
| Terminal copy, paste, and find | Ctrl+C with a selection or Ctrl+Shift+C / Ctrl+Shift+V or right-click / Ctrl+Shift+F |

In **Settings → Shortcuts**, select a binding, press the new chord, and save. Clear a binding to send those keys to the terminal. The Ctrl+K default takes precedence over the same shell chord. Relay displays conflicts and keeps terminal copy, paste, and find reserved.

Ctrl+C interrupts the running command when there is no selection. Shift+right-click opens the terminal context menu. **Settings → Terminal** also lets you choose the context menu as the right-click action.

**Clear terminal** empties the active pane’s display and scrollback while keeping the session running. Find it in the command palette or the terminal context menu, or set a binding in **Settings → Shortcuts**. Other panes keep their history.

In **Settings → Terminal**, choose **Read Windows Terminal settings**, choose a detected profile, and import it into the settings draft. Relay preserves the order of comma-separated font faces and converts Windows Terminal font sizes from points to CSS pixels. Adjust weight, line height, and letter spacing under **Font weight and spacing**. Save named appearance presets under **Relay terminal profiles**. Local PowerShell uses its normal startup profile and remote shells provide their own prompts.

Oh My Posh themes can show a blue `pwsh` shell segment on the right. To hide it in both Relay and Windows Terminal, locate the theme selected by `oh-my-posh init pwsh --config` in your PowerShell profile. In a local copy of that theme, remove the segment with `"type": "shell"` from its `rprompt` block, then point your PowerShell profile at the copy and open a fresh session. The rest of the right prompt can stay in place.

## Backups and upgrades

Use **Settings → Backups** to choose export sections. Including stored credentials is optional and requires selecting saved connections. Keep the backup password and backup file safe. A password of 12 or more characters is required. Private key files must be transferred separately and the associated paths may need updating. Host trust still requires approval on a new installation.

To import, enter the backup password and choose the file. The preview shows section counts and merge duplicates. **Merge** keeps existing duplicates and can supply missing credentials for matching connections. **Replace** overwrites the included sections. Importing connections or workspace layout closes active terminal sessions. Standalone layout and snippet backups reconnect references by ID where the destination already has the referenced records. Missing session references become quick-connect placeholders, and missing snippet scopes become global.

The Windows installer uses the same application identity and data directory as Phase 1. Quit Relay before installing an upgrade and keep an encrypted backup if you want to migrate the workspace to another machine.

## Terminal highlighting

Open **Settings → Terminal Highlighting** to edit the Cisco, Linux, and Docker profiles or create your own. The first matching rule takes priority when ranges overlap. The live preview shows how rules apply to sample output. Each rule can match literal text or an RE2 expression, respect case or whole-word boundaries, and add foreground color, background color, or bold emphasis. RE2 supports patterns such as `error|failed` and `[0-9]+`, with bounded matching and syntax validation. Backreferences and lookaround are outside its syntax.

Set **Terminal highlighting** when editing a saved connection or folder. Relay checks the connection first, then the closest parent folder with an assignment, then the device type, then the global default. **Disabled** stops inheritance, as does selecting a disabled profile. Switches and routers use Cisco automatically unless an assignment overrides it. Other devices and local terminals use the global default, which starts disabled. **Device defaults → Use global default** bypasses a device’s automatic profile.

**Preserve ANSI colors** is enabled in the built-in profiles. Highlighting applies to the rendered viewport, including scrollback when you scroll to it. Full-screen alternate-buffer applications keep their own presentation. Copy, search, command input, and remote output use the original terminal contents.

Select **Terminal highlighting profiles** in an encrypted export to include the rules and global and device defaults. Connection and folder assignments travel with those sections. Merge keeps local defaults and built-in edits. Replace applies the imported defaults and profiles when that section is selected.
