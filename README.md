# Relay

Relay is a Windows x64 workspace for OpenSSH, PowerShell, Command Prompt, and WSL. Version 1.0.0 adds split panes, command snippets, a command palette, disconnected workspace restoration, and portable encrypted backups.

## Run on Windows

Run `release\v1.0.0\Relay Setup 1.0.0.exe` or open `release\v1.0.0\win-unpacked\Relay.exe`. The builds are unsigned. The installer preserves the application identity and data directory used by Phase 1.

Use Windows x64 with ConPTY and Windows OpenSSH Client 9.5 or later. PowerShell 7 and WSL are optional. See the [user guide](docs/USER-GUIDE.md), [security model](docs/SECURITY.md), and [changelog](CHANGELOG.md).

## Build from source

Use Node.js 22.15 or later and the Windows x64 .NET Framework compiler, normally available under `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319`.

```powershell
npm.cmd ci
npm.cmd run dev
npm.cmd run package
```

`npm.cmd start` launches an existing build. Packaging creates the installer, the unpacked executable and resources, and `release\v1.0.0\SHA256SUMS.txt`. Compare the installer hash with `Get-FileHash 'release\v1.0.0\Relay Setup 1.0.0.exe' -Algorithm SHA256`.

## Verify

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
node tests/shutdown.e2e.mjs
node tests/performance.mjs
```

The Windows integration suite uses a temporary IPv4 loopback SSH fixture and PowerShell 7. When WSL and its tools are installed, the suite also tests an interactive WSL terminal and remote shell. The performance script runs three isolated Windows launches and measures startup to terminal readiness, time to display a marker after 12,000 PowerShell output lines, and the renderer working set. Test data and captures go to `.relay-test`.

### Release measurements

These are three-run medians from the same Windows machine, using one PowerShell pane and fresh Relay data directories.

| Metric | Phase 1 | v1.0.0 |
| --- | ---: | ---: |
| Startup to terminal ready | 0.970 s | 1.056 s |
| Render 12,000 lines and marker | 3.425 s | 4.460 s |
| Renderer working set at startup | 95.4 MiB | 128.9 MiB |
| Renderer working set after output | 167.6 MiB | 194.2 MiB |

The bundled [Nerd Fonts v3.4.0 symbols-only font](https://github.com/ryanoasis/nerd-fonts/tree/v3.4.0/patched-fonts/NerdFontsSymbolsOnly) is distributed with its upstream MIT license in `src/renderer/assets`.
