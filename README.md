# <img src="brand/relay.svg" width="36" height="36" alt=""> Relay

[![Version 1.2.2](https://img.shields.io/badge/version-1.2.2-7aa2f7)](https://github.com/alireza-hq/relay/releases/tag/v1.2.2) [![MIT license](https://img.shields.io/badge/license-MIT-9ece6a)](LICENSE) ![Windows x64](https://img.shields.io/badge/platform-Windows%20x64-7dcfff) [![Windows CI](https://github.com/alireza-hq/relay/actions/workflows/windows-ci.yml/badge.svg)](https://github.com/alireza-hq/relay/actions/workflows/windows-ci.yml)

Relay is a Windows desktop workspace for SSH, serial consoles, and local PowerShell, Command Prompt, and WSL sessions. It brings a searchable connection library, split terminals, and device-aware highlighting into one window.

![Relay showing a fictional network lab and highlighted Cisco-style output](docs/images/relay-terminal.png)

## Features

- **Connections.** Saved and quick OpenSSH connections, Windows COM-port consoles, nested colored folders, favorites, and device types.
- **Terminals.** Independent tabs and split panes, terminal search, pane-local clearing, and a searchable command palette. Workspace layouts reopen disconnected.
- **Highlighting.** Built-in Cisco, Linux, and Docker profiles, custom ordered rules, and a live preview. Rules preserve native ANSI colors by default.
- **Productivity.** Scoped command snippets, configurable shortcuts, and encrypted configuration backups.

<details>
<summary>Highlighting settings preview</summary>

![Relay highlighting settings with fictional Cisco sample output](docs/images/relay-highlighting.png)

</details>

## Download and install

Download the [Windows x64 installer](https://github.com/alireza-hq/relay/releases/download/v1.2.2/Relay.Setup.1.2.2.exe) and [SHA-256 checksums](https://github.com/alireza-hq/relay/releases/download/v1.2.2/SHA256SUMS.txt) from [GitHub Releases](https://github.com/alireza-hq/relay/releases). Compare the installer hash before running it. The installer is unsigned and Windows may show a SmartScreen warning. Windows OpenSSH Client 9.5 or later is required for SSH. PowerShell 7 and WSL are optional.

```powershell
Get-FileHash -LiteralPath 'Relay.Setup.1.2.2.exe' -Algorithm SHA256
```

## Keyboard shortcuts

| Action | Default |
| --- | --- |
| Command palette | Ctrl+K |
| New local tab | Ctrl+Shift+T |
| Close tab | Ctrl+Shift+W |
| Split vertically / horizontally | Ctrl+Shift+D / Ctrl+Shift+H |
| Next / previous pane | Ctrl+Shift+Right / Ctrl+Shift+Left |
| Find in terminal | Ctrl+Shift+F |
| Clear active terminal | Ctrl+Shift+L |

See the [user guide](docs/USER-GUIDE.md) for all shortcuts and configuration.

## Build from source

Use Windows x64 with Node.js 22.15 or later and the Windows x64 .NET Framework compiler.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run dev
npm.cmd run package
```

Packaging writes the installer and checksums to `release/v1.2.2/`. The stack is Electron, React, TypeScript, Vite, Tailwind CSS, xterm.js, node-pty/ConPTY, Windows OpenSSH, SQLite, Windows DPAPI, and Electron Builder.

## Security and privacy

Relay keeps its workspace local, verifies SSH host keys, and protects saved credentials with Windows DPAPI. Backup exports use authenticated encryption. Relay has no account, cloud sync, or telemetry. [Security model](docs/SECURITY.md) · [Report a vulnerability](SECURITY.md)

## Project resources

[User guide](docs/USER-GUIDE.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Brand assets](brand/README.md)
