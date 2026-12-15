$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$output = Join-Path $root 'bin\Release'
$package = Join-Path $root 'QuickLook.Plugin.HwpViewer.qlplugin'
$zip = Join-Path $root ("HwpViewer-" + [guid]::NewGuid().ToString('N') + ".zip")

$files = Get-ChildItem -LiteralPath $output | Where-Object { $_.Extension -notin '.pdb', '.xml' }
Compress-Archive -LiteralPath $files.FullName -DestinationPath $zip
Move-Item -LiteralPath $zip -Destination $package -Force
