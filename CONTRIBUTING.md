# Contributing to Relay

Use the [bug report or feature request form](https://github.com/alireza-hq/relay/issues/new/choose). Send security reports through the [private reporting process](SECURITY.md).

## Making a change

1. Keep each pull request focused. Describe the behavior, why it is needed, and how you verified it.
2. Follow the [build instructions](README.md#build-from-source) and run `npm.cmd run typecheck`, `npm.cmd test`, and `npm.cmd run build`.
3. Use disposable fixtures and fictional hostnames such as `switch.example.net`. Use loopback for automated SSH tests. Keep real hostnames, keys, credentials, paths, databases, and backups out of commits, screenshots, and reports.
4. Update the [user guide](docs/USER-GUIDE.md) and [changelog](CHANGELOG.md) for user-facing changes.

The interactive Windows regression suite runs locally with `npm.cmd run test:e2e`. Run the additional controlled SSH suites with `node tests/highlighting.e2e.mjs` and `node tests/legacy-ssh.e2e.mjs`. Windows Terminal, WSL, and hardware-dependent checks vary by machine.

## Release preparation

For a release, add notes in `docs/releases/v<version>.md` and ensure the version in `package.json` matches the tag. A local package can be staged with `pwsh -File scripts/stage-release.ps1 -Tag v1.2.2` after packaging. Review only the installer, its checksum, and the notes from `release/github-ready/v1.2.2/`. The tag-triggered workflow creates a draft GitHub Release from a source tag. The installer includes that tag’s license. The maintainer reviews the draft and publishes it separately.
