# Relay

Relay is a local Windows workspace for OpenSSH connections and interactive terminals. It uses Electron, React, xterm.js, node-pty with ConPTY, and SQLite. Passwords and private-key passphrases are encrypted with Windows DPAPI through Electron safeStorage.

## Run on Windows

Use Windows x64 with ConPTY, Windows OpenSSH Client 9.5 or later, and Node.js 22.15 or later for development. PowerShell 7 and WSL are optional. Windows Terminal and an installed Nerd Font can supply appearance settings.

```powershell
npm ci
npm run dev
```

After building, `npm start` starts the existing build. To build the Windows installer:

```powershell
npm run package
```

The installer is `release\Relay Setup 0.1.0.exe`. The unpacked build is `release\win-unpacked\Relay.exe`. These local builds are unsigned.

## Workspace

- Double-click a saved host to connect. Right-click a host or folder for edit, duplicate, move, favorites, and delete actions. Drag hosts or folders onto a folder or the **Saved hosts** header to move them to the top level. Deleting a folder moves its contents one level up.
- The plus button starts the default local shell. Its dropdown lists detected local shells and WSL distributions. Right-click a terminal tab to rename, duplicate, disconnect, reconnect, or close it. Drag tabs to reorder them.
- Use **Ctrl+K** for quick connect, **Ctrl+Shift+T** for a local terminal, and **Ctrl+Tab** to cycle through tabs. Terminal shortcuts include **Ctrl+Shift+C** to copy, **Ctrl+Shift+V** to paste, and **Ctrl+Shift+F** to search.
- In **Settings → Terminal**, choose **Read Windows Terminal settings**, select a detected profile, choose **Import**, and save. The import reads existing configuration and installed font names. Windows Terminal sizes are converted from points to CSS pixels. Background opacity applies within Relay's window.
- Local PowerShell starts with its normal profile. Relay includes the Nerd Fonts symbols-only font as a fallback for Powerline and prompt glyphs. Remote interactive prompts come from the remote shell.

## SSH

Relay authenticates through the Windows OpenSSH Client. For agent authentication, add the key to your Windows OpenSSH agent and select **SSH agent**. To use a key file directly, choose **Private key** and optionally enter its passphrase. **Test connection** checks host verification and SSH authentication without requesting an interactive remote shell.

Relay pins a host key after explicit approval and uses strict OpenSSH verification for each connection. Compare the displayed SHA-256 fingerprint with a trusted source. Relay blocks changed keys. If a change is expected and independently verified, remove the old pin under **Settings → Trusted hosts**, then approve the new fingerprint.

Initial working directories and startup commands use a POSIX-compatible remote shell. They run on a newly opened SSH tab. Manual and automatic reconnection skip startup commands. Bounded automatic reconnection applies to saved profiles after an unexpected loss.

Connection metadata, settings, host pins, and encrypted credentials are stored in the local Relay SQLite database under the user's Electron application-data directory. The authentication helper returns a credential once through a local named pipe after validating the exact OpenSSH prompt. The helper is built from `src/native/AskPass.cs` using the Windows .NET Framework compiler.

## Verification

```powershell
npm run typecheck
npm test
npm run build
npm run test:e2e
```

The end-to-end suite launches real Electron windows, exercises local ConPTY shells, and starts an ephemeral SSH server on IPv4 loopback. WSL and its installed terminal tools provide optional interactive remote coverage. Test data and screenshots go under the ignored `.relay-test` directory. The integration suite expects PowerShell 7 on the test machine.

The bundled [Nerd Fonts v3.4.0 symbols-only font](https://github.com/ryanoasis/nerd-fonts/tree/v3.4.0/patched-fonts/NerdFontsSymbolsOnly) is distributed with its upstream MIT license in `src/renderer/assets`.
