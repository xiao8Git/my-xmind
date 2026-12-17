# Run in PowerShell 7 on a Windows x64 build host.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location (Join-Path $PSScriptRoot '..')
if (!$IsWindows) { throw 'Windows is required to compile and package Zhitu for Windows.' }
$version = (Get-Content -Raw -Encoding utf8 'package.json' | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Unexpected application version.' }
if ($env:GITHUB_REF_TYPE -eq 'tag' -and $env:GITHUB_REF_NAME -ne "v$version") {
  throw "Expected version tag v$version"
}
$iscc = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe'
if (!(Test-Path $iscc)) { $iscc = (Get-Command ISCC.exe).Source }
$zip = Join-Path $env:ProgramFiles '7-Zip\7z.exe'
if (!(Test-Path $zip)) { $zip = (Get-Command 7z.exe).Source }
$build = Join-Path $PWD '.cache\windows'
$assets = Join-Path $build 'resources'
$cache = Join-Path $PWD '.cache\speech'
$output = Join-Path $PWD 'release\windows'
New-Item -ItemType Directory -Force $assets, $cache, $output | Out-Null
$env:GOCACHE = Join-Path $PWD '.cache\go'
$env:CGO_ENABLED = '0'
$env:GOARCH = 'amd64'
$env:GOOS = 'windows'
$env:electron_config_cache = Join-Path $PWD '.cache\electron'

npm run bundle
node scripts/agent-page.mjs
Copy-Item -LiteralPath 'release\枝图.html' -Destination "$assets\index.html"
Copy-Item -LiteralPath '.cache\agent\Agent.html' -Destination $assets
Push-Location collab
try {
  go build -trimpath -ldflags '-s -w' -o "$assets\zhitu-room.exe" .
} finally { Pop-Location }
go build -trimpath -ldflags '-s -w' -o "$assets\zhitu-agent.exe" .\windows\agent.go

$source = Join-Path $cache 'whisper.cpp'
if (!(Test-Path "$source\.git")) {
  git -c core.autocrlf=false clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp $source
}
if ((git -C $source rev-parse HEAD) -ne '96ec4d9823e9d0211944172da35f9f29134af990') {
  throw 'Unexpected whisper.cpp source revision.'
}
$model = Join-Path $cache 'ggml-small-q5_1.bin'
$hash = 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb'
if (!(Test-Path -LiteralPath $model)) {
  curl.exe --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin' -o "$model.partial"
  if ((Get-FileHash "$model.partial").Hash -ne $hash) { throw 'Incomplete speech model.' }
  Move-Item "$model.partial" $model
}
if ((Get-FileHash $model).Hash -ne $hash) { throw 'Unexpected model checksum.' }
Copy-Item $model $assets
# Hosted runner images change their VS version. Match the installed x64
# C++ toolset with a generator supported by this copy of CMake.
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$instances = & $vswhere -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -format json -utf8 | Out-String | ConvertFrom-Json
$generators = (cmake -E capabilities | ConvertFrom-Json).generators.name
$generator = $null
foreach ($instance in ($instances | Sort-Object { [version]$_.installationVersion } -Descending)) {
  $major = ([version]$instance.installationVersion).Major
  $generator = $generators | Where-Object { $_ -like "Visual Studio $major *" } | Select-Object -First 1
  if ($generator) {
    $vs = $instance.installationPath
    break
  }
}
if (!$generator) { throw 'CMake cannot find a matching installed Visual Studio C++ toolset.' }
Write-Host "Building with $generator at $vs"
$native = Join-Path $build "native-vs$major"
cmake -S scripts/speech -B $native -G $generator -A x64 "-DCMAKE_GENERATOR_INSTANCE=$vs" "-DWHISPER_SRC=$($source.Replace('\','/'))" -DCMAKE_POLICY_DEFAULT_CMP0091=NEW
cmake --build $native --config Release --target zhitu-speech zhitu-media --parallel 3
Copy-Item "$native\Release\zhitu-speech.exe","$native\Release\zhitu-media.exe" $assets

node windows/node_modules/electron/install.js
node windows/package.mjs
& $iscc /Qp "/DMyVersion=$version" windows\setup.iss
$portable = Join-Path $build "portable-$([guid]::NewGuid().ToString('N')).zip"
Push-Location $build
try {
  & $zip a -tzip -mx=3 -mcu=on -bso0 $portable 'Zhitu'
  & $zip t -bso0 $portable
} finally { Pop-Location }
Move-Item -Force $portable "$output\Zhitu-Windows-x64-Portable.zip"
$names = 'Zhitu-Windows-x64-Setup.exe','Zhitu-Windows-x64-Portable.zip'
$manifest = foreach ($file in $names) {
  $item = Get-Item -LiteralPath "$output\$file"
  if ($item.Length -lt 180000000) { throw "Unexpected size of $file" }
  (Get-FileHash $item.FullName).Hash.ToLowerInvariant() + '  ' + $file
}
Set-Content -Path "$output\SHA256SUMS-Windows.txt" -Value $manifest -Encoding ascii
$manifest
