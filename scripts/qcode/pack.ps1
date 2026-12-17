$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '../..')
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $inputDir = (Resolve-Path 'artifacts/portable').Path
  $zip = Join-Path (Resolve-Path 'artifacts').Path ('payload-' + [guid]::NewGuid().ToString('N') + '.zip')
  $output = Join-Path $PWD 'release'
  New-Item -ItemType Directory -Force $output | Out-Null
  $bytes = (Get-ChildItem $inputDir -File -Recurse | Measure-Object -Property Length -Sum).Sum
  [IO.Compression.ZipFile]::CreateFromDirectory($inputDir,$zip,[IO.Compression.CompressionLevel]::Optimal,$false)
  $hash = (Get-FileHash $zip -Algorithm SHA256).Hash
  $source = 'static class Payload {public const string Hash="'+$hash+'";public const long Bytes='+$bytes+'L;}'
  Set-Content -LiteralPath 'artifacts/Payload.cs' -Value $source -Encoding ascii
  $exe = Join-Path $output 'Cogpit QCode.exe'
  & "$env:SystemRoot/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /win32icon:build\icon.ico /r:System.IO.Compression.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll "/resource:$zip,app.zip" "/out:$exe" scripts\qcode\Launcher.cs artifacts\Payload.cs
  if ($LASTEXITCODE) {throw "Could not build launcher"}
  Get-FileHash -LiteralPath $exe
} finally {
  if ($zip -and (Test-Path -LiteralPath $zip)) {Remove-Item -LiteralPath $zip}
  Pop-Location
}
