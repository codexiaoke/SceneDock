param(
  [Alias('prefix')][string]$InstallRoot = "$env:LOCALAPPDATA\SceneDock\program",
  [Alias('source')][string]$SourceDir = '',
  [Alias('bundle')][string]$BundlePath = '',
  [Alias('data-dir')][string]$DataDir = '',
  [Alias('no-open')][switch]$NoOpen,
  [Alias('no-start')][switch]$NoStart
)
$ErrorActionPreference = 'Stop'
$NodeVersion = '24.15.0'
$Stage = Join-Path $InstallRoot ('.install-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $Stage | Out-Null
function Run-Native([string]$Program, [string[]]$Arguments) { & $Program @Arguments; if ($LASTEXITCODE -ne 0) { throw "命令失败: $Program" } }
try {
  if ($BundlePath) {
    if ($BundlePath.StartsWith('https://')) {
      Invoke-WebRequest -UseBasicParsing $BundlePath -OutFile "$Stage\bundle.tar.gz"
      Invoke-WebRequest -UseBasicParsing "$BundlePath.sha256" -OutFile "$Stage\bundle.sha256"
      $Archive = "$Stage\bundle.tar.gz"; $Checksum = "$Stage\bundle.sha256"
    } else { $Archive = (Resolve-Path $BundlePath).Path; $Checksum = "$Archive.sha256" }
    $Expected = ((Get-Content $Checksum -Raw).Trim() -split '\s+')[0]
    if ((Get-FileHash $Archive -Algorithm SHA256).Hash.ToLower() -ne $Expected.ToLower()) { throw '发行包 SHA-256 校验失败。' }
    $Payload = "$Stage\package"; New-Item -ItemType Directory $Payload | Out-Null
    $Entries = & tar -tzf $Archive; if ($LASTEXITCODE -ne 0) { throw '无法读取发行包。' }
    if ($Entries | Where-Object { $_ -match '(^/|(^|/)\.\.(/|$))' }) { throw '发行包包含不安全路径。' }
    Run-Native 'tar' @('-xzf', $Archive, '-C', $Payload)
  } else {
    if (-not $SourceDir) { $SourceDir = Split-Path $PSScriptRoot -Parent }
    $SourceDir = (Resolve-Path $SourceDir).Path
    if (-not (Test-Path "$SourceDir\package-lock.json")) { throw '请从源码仓库运行，或通过 -BundlePath 提供发行包。' }
    $Architecture = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $Filename = "node-v$NodeVersion-win-$Architecture.zip"
    Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/v$NodeVersion/$Filename" -OutFile "$Stage\node.zip"
    Invoke-WebRequest -UseBasicParsing "https://nodejs.org/dist/v$NodeVersion/SHASUMS256.txt" -OutFile "$Stage\node.sha256"
    $Line = Get-Content "$Stage\node.sha256" | Where-Object { $_ -match ([regex]::Escape($Filename) + '$') }
    if (-not $Line) { throw '运行时校验记录缺失。' }
    $Expected = ($Line -split '\s+')[0]
    if ((Get-FileHash "$Stage\node.zip" -Algorithm SHA256).Hash.ToLower() -ne $Expected) { throw '运行时校验失败。' }
    Expand-Archive "$Stage\node.zip" "$Stage\runtime"
    $Runtime = "$Stage\runtime\node-v$NodeVersion-win-$Architecture"; $Node = "$Runtime\node.exe"
    $PreviousPath = $env:PATH
    try {
      $env:PATH = "$Runtime;$PreviousPath"; Push-Location $SourceDir
      Run-Native $Node @("$Runtime\node_modules\npm\bin\npm-cli.js", 'ci', '--include=dev', '--ignore-scripts', '--no-fund')
      Run-Native $Node @("$Runtime\node_modules\npm\bin\npm-cli.js", 'run', 'check')
      Run-Native $Node @("$Runtime\node_modules\npm\bin\npm-cli.js", 'run', 'build')
    } finally { Pop-Location; $env:PATH = $PreviousPath }
    $Payload = "$Stage\package"; New-Item -ItemType Directory "$Payload\runtime" -Force | Out-Null
    Copy-Item "$SourceDir\dist" "$Payload\app" -Recurse
    Copy-Item $Node "$Payload\runtime\node.exe"; Copy-Item "$Runtime\LICENSE" "$Payload\runtime\LICENSE"
    Copy-Item "$SourceDir\scripts\install.ps1" "$Payload\install.ps1"; Copy-Item "$SourceDir\scripts\install.sh" "$Payload\install.sh"
    (Get-Content "$SourceDir\package.json" -Raw | ConvertFrom-Json).version | Set-Content "$Payload\VERSION" -Encoding ASCII
  }
  if (-not (Test-Path "$Payload\app\cli\main.mjs")) { throw '发行文件不完整。' }
  $Version = (Get-Content "$Payload\VERSION" -Raw).Trim()
  if ($Version -notmatch '^[0-9A-Za-z.-]+$') { throw '发行版本无效。' }
  $Config = @{}; if (Test-Path "$InstallRoot\config.json") { $Existing = Get-Content "$InstallRoot\config.json" -Raw | ConvertFrom-Json; $Existing.PSObject.Properties | ForEach-Object { $Config[$_.Name]=$_.Value } }
  if ($DataDir) { $Config.dataDir = $DataDir }; if ($SourceDir) { $Config.sourceDir=$SourceDir }
  if (Test-Path "$InstallRoot\bin\scenedock.cmd") { Run-Native "$InstallRoot\bin\scenedock.cmd" @('backup'); Run-Native "$InstallRoot\bin\scenedock.cmd" @('stop') }
  $Config | ConvertTo-Json | Set-Content "$InstallRoot\config.json" -Encoding UTF8
  New-Item -ItemType Directory -Force "$InstallRoot\versions", "$InstallRoot\bin" | Out-Null
  $Destination = "$InstallRoot\versions\$Version-$([Guid]::NewGuid().ToString('N'))"
  Move-Item $Payload $Destination
  [IO.File]::WriteAllText("$InstallRoot\current.txt", $Destination, [Text.UTF8Encoding]::new($false))
  $Launcher = '@echo off' + "`r`n" + 'chcp 65001 >nul' + "`r`n" + 'set "SCENEDOCK_INSTALL_ROOT=%~dp0.."' + "`r`n" + 'set /p SCENEDOCK_CURRENT=<"%SCENEDOCK_INSTALL_ROOT%\current.txt"' + "`r`n" + '"%SCENEDOCK_CURRENT%\runtime\node.exe" "%SCENEDOCK_CURRENT%\app\cli\main.mjs" %*' + "`r`n"
  [IO.File]::WriteAllText("$InstallRoot\bin\scenedock.cmd", $Launcher, [Text.Encoding]::ASCII)
  Write-Host "映台 $Version 安装完成：$InstallRoot\bin\scenedock.cmd"
  if (-not $NoStart) { if ($NoOpen) { Run-Native "$InstallRoot\bin\scenedock.cmd" @('start','--no-open') } else { Run-Native "$InstallRoot\bin\scenedock.cmd" @('start') } }
} finally { if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force } }
