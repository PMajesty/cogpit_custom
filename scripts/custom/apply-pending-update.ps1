param(
    [string]$ApplicationDirectory = (Join-Path $env:LOCALAPPDATA 'Programs/Cogpit'),
    [string]$UpdateDirectory = (Join-Path $env:LOCALAPPDATA 'Cogpit/pending-update')
)
$ErrorActionPreference = 'Stop'
$applicationRoot = [IO.Path]::GetFullPath($ApplicationDirectory)
$updateRoot = [IO.Path]::GetFullPath($UpdateDirectory)
$manifestPath = Join-Path $updateRoot 'pending.json'
if (-not (Test-Path -LiteralPath $manifestPath)) { return }
$executablePath = Join-Path $applicationRoot 'Cogpit.exe'
$running = Get-Process -Name Cogpit -ErrorAction SilentlyContinue | Where-Object {
    -not $_.Path -or $_.Path -eq $executablePath
}
if ($running) { return 'Update deferred until Cogpit exits.' }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.sha256 -notmatch '^[A-Fa-f0-9]{64}$' -or $manifest.previousSha256 -notmatch '^[A-Fa-f0-9]{64}$') {
    throw 'Invalid Cogpit update manifest.'
}
$payload = Join-Path $updateRoot 'app.asar'
$installed = Join-Path $applicationRoot 'resources/app.asar'
$currentHash = (Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash
if ($currentHash -eq $manifest.sha256) { return 'Cogpit update already installed.' }
if ($currentHash -ne $manifest.previousSha256) { throw 'Cogpit changed after this update was staged; preserving the installed version.' }
if ((Get-FileHash -LiteralPath $payload -Algorithm SHA256).Hash -ne $manifest.sha256) { throw 'Cogpit update checksum mismatch.' }
$backup = Join-Path $updateRoot ('backup-' + $currentHash + '.asar')
$replacement = Join-Path $applicationRoot 'resources/app.asar.next'
Copy-Item -LiteralPath $payload -Destination $replacement -Force
[IO.File]::Replace($replacement, $installed, $backup)
if ((Get-FileHash -LiteralPath $installed -Algorithm SHA256).Hash -ne $manifest.sha256) { throw 'Installed Cogpit checksum mismatch.' }
Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $updateRoot 'applied.json') -Force
'Cogpit update installed; previous package retained in pending-update.'
