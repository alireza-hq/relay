# Relay

Relay is a Windows x64 workspace for OpenSSH, serial consoles, PowerShell, Command Prompt, and WSL. It includes an organized connection library, split panes, snippets, workspace restoration, and encrypted backups. Version 1.2.0 adds configurable keyword highlighting with Cisco, Linux, and Docker profiles.

## Run on Windows

Run `release\v1.2.0\Relay Setup 1.2.0.exe` or open `release\v1.2.0\win-unpacked\Relay.exe`. The builds are unsigned. The installer keeps Relay’s existing data directory and can upgrade v1.1.1 in place.

Use Windows x64 with ConPTY and Windows OpenSSH Client 9.5 or later. PowerShell 7 and WSL are optional. See the [user guide](docs/USER-GUIDE.md), [security model](docs/SECURITY.md), and [changelog](CHANGELOG.md).

## Build from source

Use Node.js 22.15 or later and the Windows x64 .NET Framework compiler, normally available under `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319`.

```powershell
npm.cmd ci
npm.cmd run dev
npm.cmd run package
```

`npm.cmd start` launches an existing build. Packaging creates the installer, the unpacked executable and resources, and `release\v1.2.0\SHA256SUMS.txt`. Compare the installer hash with `Get-FileHash 'release\v1.2.0\Relay Setup 1.2.0.exe' -Algorithm SHA256`.

## Verify

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
node tests/legacy-ssh.e2e.mjs
node tests/highlighting.e2e.mjs
node tests/shutdown.e2e.mjs
node tests/performance.mjs
```

The Windows integration suite uses temporary IPv4 loopback SSH fixtures, including an equipment-style CLI with keyboard-interactive authentication, ANSI output, pagination, and resize requests. When WSL and its tools are installed, the suite also tests an interactive WSL terminal and remote shell. Serial tests use the SerialPort test binding for byte-level I/O and the native Windows binding for enumeration and unavailable-port errors. Set `RELAY_SERIAL_TEST_PORT` to an idle, authorized local COM port to include a native open, disconnect, and reopen check without transmitting terminal input. The performance script measures startup, output rendering, and renderer working set. Test data and captures go to `.relay-test`.

To reproduce the Windows keyscan regression, use a disposable loopback OpenSSH 8.9p1 server with an ED25519 host key and a test account. On a Windows OpenSSH client affected by [Win32-OpenSSH #2140](https://github.com/PowerShell/Win32-OpenSSH/issues/2140), set `RELAY_SSH_FIXTURE_PASSWORD` to the test account password and run `node tests/openssh-compat.e2e.mjs <port> <host-public-key-file> <test-user>`. The test requires the original keyscan error, then verifies Relay’s unknown, trusted, and changed host-key paths.

### Release measurements

These are three-run medians from the same Windows machine, using one PowerShell pane and fresh Relay data directories.

| Metric | Phase 1 | v1.0.0 |
| --- | ---: | ---: |
| Startup to terminal ready | 0.970 s | 1.056 s |
| Render 12,000 lines and marker | 3.425 s | 4.460 s |
| Renderer working set at startup | 95.4 MiB | 128.9 MiB |
| Renderer working set after output | 167.6 MiB | 194.2 MiB |

The bundled [Nerd Fonts v3.4.0 symbols-only font](https://github.com/ryanoasis/nerd-fonts/tree/v3.4.0/patched-fonts/NerdFontsSymbolsOnly) is distributed with its upstream MIT license in `src/renderer/assets`.
