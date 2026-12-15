# Run with pwsh. Use a separate .NET Framework process so the plugin DLL is
# unlocked before removing the isolated test installation.
param(
    [string]$Package = (Join-Path $PSScriptRoot '..\QuickLook.Plugin.HwpViewer.qlplugin'),
    [string]$TempDirectory = [IO.Path]::GetTempPath(),
    [string]$ExpectedVersion
)

$ErrorActionPreference = 'Stop'
$parent = [IO.Path]::GetFullPath($TempDirectory)
$name = 'HwpTest-' + [guid]::NewGuid().ToString('N')
$testRoot = Join-Path $parent $name
$install = Join-Path $testRoot '한글 #30% [portable]\QuickLook.Plugin\HwpViewer'
[IO.Directory]::CreateDirectory($testRoot) | Out-Null
try {
    [IO.Compression.ZipFile]::ExtractToDirectory((Resolve-Path -LiteralPath $Package).Path, $install)
    foreach ($file in 'QuickLook.Plugin.Hwp.dll', 'QuickLook.Plugin.Metadata.config',
                      'Microsoft.Web.WebView2.Wpf.dll', 'Microsoft.Web.WebView2.Core.dll',
                      'runtimes\win-x64\native\WebView2Loader.dll', 'index.html',
                      'viewer.js', 'viewer.css', 'rhwp.js', 'rhwp_bg.wasm') {
        if ((Get-Item -LiteralPath (Join-Path $install $file)).Length -eq 0) {
            throw "Empty package entry: $file"
        }
    }

    if ($ExpectedVersion) {
        $metadata = [xml](Get-Content -LiteralPath (Join-Path $install 'QuickLook.Plugin.Metadata.config') -Raw)
        $assembly = [Reflection.AssemblyName]::GetAssemblyName((Join-Path $install 'QuickLook.Plugin.Hwp.dll'))
        if ($metadata.Metadata.Version -ne $ExpectedVersion -or $assembly.Version.ToString(3) -ne $ExpectedVersion) {
            throw "Expected $ExpectedVersion, found metadata $($metadata.Metadata.Version) and DLL $($assembly.Version)"
        }
    }

    & powershell.exe -NoProfile -NonInteractive -OutputFormat Text -Command {
        param($folder)
        $ErrorActionPreference = 'Stop'
        $dll = [Reflection.Assembly]::LoadFrom((Join-Path $folder 'QuickLook.Plugin.Hwp.dll'))
        $flags = [Reflection.BindingFlags]'Static,NonPublic'
        $resolve = $dll.GetType('QuickLook.Plugin.Hwp.ViewerAssets', $true).GetMethod('Resolve', $flags)
        function Assert-ViewerRoot {
            if ($resolve.Invoke($null, $null) -ne $folder) { throw 'Wrong installation selected.' }
        }
        function Assert-InvalidAsset($path) {
            try { $null = $resolve.Invoke($null, $null) }
            catch {
                if ($_.Exception.GetBaseException().Message.Contains($path)) { return }
                throw
            }
            throw "Invalid resource was accepted: $path"
        }

        # The working directory can contain a complete, unrelated viewer.
        Assert-ViewerRoot
        $scriptPath = Join-Path $folder 'viewer.js'
        $original = [IO.File]::ReadAllBytes($scriptPath)
        [IO.File]::Move($scriptPath, $scriptPath + '.bak')
        Assert-InvalidAsset $scriptPath
        [IO.File]::WriteAllText($scriptPath, 'old version')
        Assert-InvalidAsset $scriptPath
        [IO.File]::WriteAllBytes($scriptPath, $original)
        Assert-ViewerRoot
        'PASS: package, installation path, missing and mismatched assets, recovery'
    } -Args $install
    if ($LASTEXITCODE -ne 0) { throw 'Package checks failed.' }
}
finally {
    $resolved = (Resolve-Path -LiteralPath $testRoot).Path
    if ($resolved -eq [IO.Path]::Combine($parent, $name)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
