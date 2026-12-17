# This script installs and removes the package only on the disposable GitHub VM.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Installation test requires an isolated GitHub-hosted Windows runner.'
}
Set-Location (Join-Path $PSScriptRoot '..\..')
$dir = Join-Path $env:RUNNER_TEMP "Zhitu 安装测试 $([guid]::NewGuid().ToString('N'))"
$installed = Join-Path $dir '安装目录'
$portable = Join-Path $dir '免安装'
$profilePath = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Zhitu'
$setup = (Resolve-Path 'release\windows\Zhitu-Windows-x64-Setup.exe').Path
$association = 'HKCU:\Software\Classes\.xmind\OpenWithProgids'
$defaultKey = 'HKCU:\Software\Classes\.xmind'
$owner = 'HKCU:\Software\Classes\Zhitu.Workbook'
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
if ((Test-Path $owner) -or (Test-Path $profilePath)) {throw 'Unexpected existing installation.'}
function Get-XmindDefault {
  if (Test-Path $defaultKey) {return (Get-Item $defaultKey).GetValue('')}
}
$before = [string](Get-XmindDefault)
New-Item -ItemType Directory -Path $dir | Out-Null
$zip = Join-Path $env:ProgramFiles '7-Zip\7z.exe'
& $zip x -bso0 'release\windows\Zhitu-Windows-x64-Portable.zip' "-o$portable"
function Install-Zhitu {
  $proc = Start-Process -FilePath $setup -ArgumentList @('/VERYSILENT','/SP-','/SUPPRESSMSGBOXES','/NORESTART','/LANG=zhcn',('/DIR="'+$installed+'"'),('/LOG="'+$dir+'\setup.log"')) -Wait -PassThru
  if ($proc.ExitCode -ne 0) {
    Get-Content -Tail 20 "$dir\setup.log"
    throw "Installer exit code $($proc.ExitCode)"
  }
  if (!(Test-Path "$installed\Zhitu.exe") -or !(Test-Path "$installed\unins000.exe")) {throw 'Installer missing files.'}
  if ((Get-Item $association).GetValueNames() -notcontains 'Zhitu.Workbook' -or [string](Get-XmindDefault) -ne $before) {throw 'File association changed.'}
  if ((Get-Item "$owner\shell\open\command").GetValue('') -ne ('"'+$installed+'\Zhitu.exe" -- "%1"')) {throw 'Unsafe open command.'}
  if ((Get-Item "$installed\Zhitu.exe").VersionInfo.ProductVersion -notlike "$version*") {throw 'Wrong version.'}
}
function Test-ZhituLaunch([string]$exe,[string]$base,[string]$label) {
  $sample = Join-Path $dir ($label+'.xmind')
  Copy-Item $base $sample
  $hash = (Get-FileHash $sample).Hash
  $time = (Get-Item $sample).LastWriteTimeUtc
  $p = Start-Process -FilePath $exe -ArgumentList @('--',('"'+$sample+'"')) -PassThru
  try {
    $found = $false
    for ($i=0;$i -lt 160;$i++) {
      Start-Sleep -Milliseconds 250
      $p.Refresh()
      if ($p.HasExited) {throw "Desktop terminated: $($p.ExitCode)"}
      $drafts = Get-ChildItem -LiteralPath "$profilePath\Drafts" -Filter '*.draft' -ErrorAction SilentlyContinue
      foreach ($entry in $drafts) {
        $meta = Get-Content -LiteralPath $entry.FullName -Encoding utf8 -TotalCount 1 | ConvertFrom-Json
        if ($meta.name -eq $label -and $meta.count -gt 1) {$found = $true;break}
      }
      if ($found) {break}
    }
    if (!$found) {throw "No draft for $label. Title $($p.MainWindowTitle)"}
    if (!$p.CloseMainWindow() -or !$p.WaitForExit(25000)) {throw 'Desktop did not close cleanly.'}
    if ($hash -ne (Get-FileHash $sample).Hash -or $time -ne (Get-Item $sample).LastWriteTimeUtc) {throw 'Original file changed.'}
    Write-Host "PASS Desktop opened $label and saved a separate draft."
  } finally {
    if (!$p.HasExited) {$p.Kill($true)}
    $p.Dispose()
  }
}
Install-Zhitu
$files = Get-ChildItem -LiteralPath "$portable\Zhitu" -Recurse -File
foreach ($f in $files) {
  $relative = [System.IO.Path]::GetRelativePath("$portable\Zhitu",$f.FullName)
  if ((Get-FileHash -LiteralPath $f.FullName).Hash -ne (Get-FileHash -LiteralPath "$installed\$relative").Hash) {throw "Different file $relative"}
}
if ((Get-ChildItem -LiteralPath "$installed\示例导图" -Filter '*.xmind').Count -ne 6) {throw 'Missing examples.'}
Write-Host "PASS Installed and portable packages match ($($files.Count) files)."
Test-ZhituLaunch "$installed\Zhitu.exe" 'tests\fixtures\official.xmind' '窗口示例 A'
$originalDraft = @(Get-ChildItem "$profilePath\Drafts" -Filter '*.draft')[0].FullName
Install-Zhitu
if (!(Test-Path -LiteralPath $originalDraft)) {throw 'Reinstall removed user data.'}
Test-ZhituLaunch "$portable\Zhitu\Zhitu.exe" 'tests\fixtures\legacy.xmind' '旧版示例 B'
node tests/native/agent.mjs "$installed\resources\zhitu-agent.exe"
$uninstall = Start-Process -FilePath "$installed\unins000.exe" -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART') -Wait -PassThru
if ($uninstall.ExitCode -ne 0 -or (Test-Path "$installed\Zhitu.exe") -or (Test-Path $owner) -or [string](Get-XmindDefault) -ne $before) {throw 'Uninstaller failed.'}
if (!(Test-Path -LiteralPath $originalDraft)) {throw 'Uninstall removed user data.'}
Write-Host 'PASS Upgrade and uninstall preserved drafts and the existing Xmind association.'
