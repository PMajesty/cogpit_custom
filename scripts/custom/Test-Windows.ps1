# Windows ships a WSL bash launcher. These tests need Git Bash, printf and OpenSSL.
[CmdletBinding()]
param(
    [switch]$Public,
    [string[]]$Files,
    [string]$GitRoot = (Split-Path -Parent (Split-Path -Parent (Get-Command git.exe -ErrorAction Stop).Source)),
    [int]$Workers = [Math]::Max(1, [Math]::Floor([Environment]::ProcessorCount / 2))
)
$ErrorActionPreference = 'Stop'
$gitBin = Join-Path $GitRoot 'usr\bin'
foreach ($name in 'bash.exe','printf.exe','openssl.exe') {
    if (-not (Test-Path -LiteralPath (Join-Path $gitBin $name))) {
        throw "Missing $name in $gitBin. Pass -GitRoot with your Git for Windows folder."
    }
}
$bun = (Get-Command bun.exe -ErrorAction Stop).Source
$previousPath = $env:PATH
$previousHome = $env:HOME
$previousProfile = $env:USERPROFILE
$previousTeam = $env:COGPIT_WITHOUT_TEAM
Push-Location (Join-Path $PSScriptRoot '..\..')
try {
    $env:PATH = "$gitBin;$previousPath"
    $env:USERPROFILE = [IO.Path]::GetFullPath($previousProfile)
    $env:HOME = $env:USERPROFILE
    if ($Public) { $env:COGPIT_WITHOUT_TEAM = '1' }
    & $bun run test "--maxWorkers=$Workers" @Files
    if ($LASTEXITCODE -ne 0) { throw "Test run failed with exit code $LASTEXITCODE" }
} finally {
    $env:PATH = $previousPath
    $env:HOME = $previousHome
    $env:USERPROFILE = $previousProfile
    $env:COGPIT_WITHOUT_TEAM = $previousTeam
    Pop-Location
}
