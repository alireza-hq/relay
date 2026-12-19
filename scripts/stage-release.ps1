param([Parameter(Mandatory)][string]$Tag)

$ErrorActionPreference = 'Stop'
$package = Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json
if ($Tag -cne "v$($package.version)" -or $Tag -notmatch '^v\d+\.\d+\.\d+$') {
  throw 'Release tag must match the stable package version.'
}

$source = $package.build.directories.output
$notes = Join-Path 'docs/releases' "$Tag.md"
$installer = "Relay Setup $($package.version).exe"
$hash = (Get-FileHash -LiteralPath (Join-Path $source $installer) -Algorithm SHA256).Hash.ToLowerInvariant()
$checksum = "$hash  $installer"
if ($checksum -cnotin (Get-Content -LiteralPath (Join-Path $source 'SHA256SUMS.txt'))) {
  throw 'Installer hash does not match the production package manifest.'
}
if (!(Test-Path -LiteralPath $notes -PathType Leaf)) { throw "Add release notes at $notes." }

$destination = Join-Path 'release/github-ready' $Tag
$assetName = "Relay.Setup.$($package.version).exe"
New-Item -Path $destination -ItemType Directory -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $source $installer) -Destination (Join-Path $destination $assetName)
Copy-Item -LiteralPath $notes -Destination (Join-Path $destination 'release-notes.md')
Set-Content -LiteralPath (Join-Path $destination 'SHA256SUMS.txt') -Value "$hash  $assetName" -Encoding ascii
