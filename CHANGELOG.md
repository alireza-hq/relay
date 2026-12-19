# Changelog

## 1.2.2 · 2026-12-19

- Initial public GitHub release under the MIT license.
- Includes public documentation, contribution and security policies, and reproducible Windows build and release workflows.
- Ships dependency license notices with the installer. Existing Relay profiles, settings and workspace layouts remain compatible.
- [GitHub release notes](docs/releases/v1.2.2.md)

## 1.2.1 · 2026-12-16

- [GitHub release notes](docs/releases/v1.2.1.md)
- Keep terminal highlights consistent through Cisco pagination, scrollback, resizing, and tab or pane changes. Recognize tightly spaced Cisco status and VLAN fields.
- Add **Clear terminal** for the active pane. Use Ctrl+Shift+L, the terminal context menu, or the command palette. Clearing discards display history locally and keeps the session running.

## 1.2.0 · 2026-12-16

- Add terminal keyword highlighting with literal and bounded RE2 matching, whole-word and case controls, ordered rules, foreground and background colors, and bold emphasis.
- Add Cisco, Linux, and Docker highlighting profiles, custom profiles with live previews, and connection, folder, and device defaults. Switches and routers select Cisco automatically.
- Preserve native ANSI colors by default and include highlighting profiles and assignments in encrypted configuration backups.
- Ship the Routed R on the application, Windows executable, installer, and desktop shortcut.

## 1.1.1 · 2026-12-16

- Evaluate the user's OpenSSH host configuration and use the same negotiation options during fingerprint verification, connection tests, and terminal sessions.
- Add per-connection OpenSSH defaults, Legacy Cisco, and custom compatibility settings. Strict host verification remains enabled.
- Fix icon and input spacing in snippet search and the command palette. Respect ordered Windows Terminal font fallbacks and refresh terminal layout after font loading and display-scale changes. Use the same icon throughout Windows and Relay.

## 1.1.0 · 2026-12-16

- Added persistent mixed ordering for connections and folders, drag insertion markers, hover-to-expand nesting, and alphabetical sorting.
- Added folder icon colors and device type icons for servers, switches, routers, firewalls, and other equipment.
- Added native OpenSSH keyboard-interactive authentication and interactive CLI sessions for equipment without a POSIX shell.
- Added saved Windows COM-port profiles with configurable serial line settings and access from existing tabs and split panes.
- Added a SQLite migration that keeps existing connection IDs, encrypted credentials, settings, and workspace layouts.

## 1.0.1 · 2026-12-16

- Fixed SSH connections on Windows OpenSSH versions affected by the `ssh-keyscan` key-exchange bug. Relay uses `ssh.exe` for host verification, accepts existing OpenSSH `known_hosts` entries, and prompts for unknown fingerprints. Changed host keys remain blocked.
- Distinguished network, authentication, host-key, and key-exchange failures in connection messages.
- Made right-click paste the terminal default. Ctrl+C copies a selection and still interrupts the running command when no text is selected.

## 1.0.0 · 2026-12-16

- Added nested terminal splits, draggable dividers, independent pane focus, and pane maximization.
- Added scoped command snippets, an explicit execution action, and a searchable command palette with configurable shortcuts.
- Added disconnected workspace restoration, saved-session reconnect controls, and portable encrypted backups with merge and replace previews.
- Added named terminal appearance profiles, configurable weight and spacing, and Windows Terminal font-weight import.
- Bounded terminal output and added an acknowledgement path from the renderer. Tightened the renderer origin, terminal clipboard and hyperlink handling, and diagnostic log reads.
- Updated release dependencies and added SHA-256 checksums for the Windows x64 installer and unpacked files.

## 0.1.0

- Initial Windows release with local and OpenSSH terminals, saved host organization, strict host-key verification, SQLite persistence, and DPAPI-backed credentials.
