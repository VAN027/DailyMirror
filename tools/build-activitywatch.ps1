param([switch]$Force)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repoRoot = Split-Path $PSScriptRoot -Parent
$cache = Join-Path $repoRoot '.tmp/activitywatch-source'
$output = Join-Path $repoRoot 'build/activitywatch-runtime'
$python = Join-Path $repoRoot '.tmp/activitywatch-build-env/Scripts/python.exe'
$sources = @{
  'aw-core' = '5d34ffeb47870d07baa55943cbba19cfe1fac67c'
  'aw-client' = '94717f0bbe0c59e0052573662ddcea42c2f8443c'
  'aw-server' = '511639b59b242093e8fe2106da6a2c4cc89aa994'
  'aw-watcher-window' = 'c8814e49780ec735caba0bca15982ef28d71900b'
  'aw-watcher-afk' = '5aaab7429f7d6cc1604e3e23188dcc356d5b818c'
}
$entry = Join-Path $repoRoot 'electron/activitywatch/runtime.py'
$lock = Join-Path $repoRoot 'tools/activitywatch-requirements.txt'
$notices = Join-Path $repoRoot 'tools/activitywatch-license-notices.py'
$buildHash = (@($entry, $lock, $notices, $PSCommandPath) | ForEach-Object { (Get-FileHash $_ -Algorithm SHA256).Hash }) -join ':'
$manifest = Join-Path $output 'version.json'
if (!$Force -and (Test-Path $manifest) -and (Test-Path (Join-Path $output 'aw-runtime/aw-runtime.exe'))) {
  $prior = Get-Content $manifest -Raw | ConvertFrom-Json
  if ($prior.buildSha256 -eq $buildHash) { Write-Output 'Pinned ActivityWatch runtime already built.'; exit 0 }
}
New-Item -ItemType Directory -Force $cache,$output | Out-Null
$paths = @()
foreach ($component in ($sources.Keys | Sort-Object)) {
  $sha = $sources[$component]
  $archive = Join-Path $cache "$component.zip"
  $sourceDir = Join-Path $cache "$component-$sha"
  if (!(Test-Path -LiteralPath $sourceDir)) {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 90 "https://codeload.github.com/ActivityWatch/$component/zip/$sha" -OutFile $archive
    Expand-Archive -LiteralPath $archive -DestinationPath $cache -Force
  }
  $paths += $sourceDir
}
if (!(Test-Path $python)) { python -m venv (Split-Path (Split-Path $python -Parent) -Parent); if ($LASTEXITCODE) { throw 'Python build environment failed' } }
& $python -m pip install --disable-pip-version-check -r $lock @paths
if ($LASTEXITCODE) { throw 'ActivityWatch dependencies failed' }
& $python -m PyInstaller --noconfirm --clean --onedir --name aw-runtime --distpath $output --workpath (Join-Path $repoRoot '.tmp/activitywatch-pyinstaller') --specpath (Join-Path $repoRoot '.tmp') --collect-all aw_core --collect-all aw_datastore --collect-all aw_query --collect-all aw_transform --collect-all aw_client --collect-all aw_server --collect-data flask_restx --collect-data jsonschema_specifications --hidden-import aw_watcher_window.main --hidden-import aw_watcher_afk.__main__ --hidden-import win32timezone $entry
if ($LASTEXITCODE) { throw 'ActivityWatch runtime build failed' }
$licenses = Join-Path $output 'licenses'
New-Item -ItemType Directory -Force $licenses | Out-Null
foreach ($component in $sources.Keys) {
  $sourceDir = Join-Path $cache "$component-$($sources[$component])"
  Copy-Item -LiteralPath (Join-Path $sourceDir 'LICENSE.txt') -Destination (Join-Path $licenses "$component-LICENSE.txt") -Force
  Copy-Item -LiteralPath (Join-Path $cache "$component.zip") -Destination (Join-Path $licenses "$component-source.zip") -Force
}
Copy-Item -LiteralPath $entry -Destination (Join-Path $licenses 'dailymirror-runtime.py') -Force
& $python (Join-Path $repoRoot 'tools/activitywatch-license-notices.py') $licenses
if ($LASTEXITCODE) { throw 'ActivityWatch license collection failed' }
@{version='pinned-source';sources=$sources;buildSha256=$buildHash} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $manifest -Encoding UTF8
Write-Output 'ActivityWatch private runtime built; no user Python installation is needed.'
