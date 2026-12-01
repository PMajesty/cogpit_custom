param(
    [string]$ProxyUri = 'http://127.0.0.1:2080',
    [string]$PythonExecutable = 'python',
    [string]$CodexHome = (Join-Path $env:USERPROFILE '.codex'),
    [string]$AppPath = (Join-Path $env:LOCALAPPDATA 'Programs/Cogpit/Cogpit.exe')
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $AppPath -PathType Leaf)) { throw "Cogpit is not installed at $AppPath" }
$pythonPath = (Get-Command $PythonExecutable -ErrorAction Stop).Source
& $pythonPath -c 'from PIL import Image' 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Install Pillow in the selected Python environment first.' }
$supportDir = Join-Path $env:LOCALAPPDATA 'Cogpit'
New-Item -ItemType Directory -Path $supportDir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'make_thumbnail.py') -Destination (Join-Path $supportDir 'make_thumbnail.py') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'apply-pending-update.ps1') -Destination (Join-Path $supportDir 'apply-pending-update.ps1') -Force
try { & (Join-Path $supportDir 'apply-pending-update.ps1') -ApplicationDirectory (Split-Path -Parent $AppPath) | Out-Null }
catch { Write-Warning $_.Exception.Message }
$env:HTTP_PROXY = $ProxyUri
$env:HTTPS_PROXY = $ProxyUri
$env:ALL_PROXY = $ProxyUri
$env:NO_PROXY = 'localhost,127.0.0.1,::1'
$env:CODEX_HOME = $CodexHome
$env:COGPIT_CODEX_SIDEBAR = '1'
$env:COGPIT_IMAGE_PYTHON = $pythonPath
$env:PATH = (Join-Path $supportDir 'bin') + ';' + $env:PATH
Remove-Item Env:CODEX_APP_TOOLS_PIPE_PATH -ErrorAction SilentlyContinue
Remove-Item Env:COGPIT_PROVIDER_EXECUTABLE -ErrorAction SilentlyContinue
$appArguments = @('--force-renderer-accessibility', '--proxy-bypass-list=localhost;127.0.0.1;[::1]')
if ($ProxyUri) { $appArguments += "--proxy-server=$ProxyUri" }
Start-Process -FilePath $AppPath -ArgumentList $appArguments
