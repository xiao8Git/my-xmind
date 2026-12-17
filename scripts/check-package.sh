#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache
output="$(mktemp -d "$PWD/.cache/package-check.XXXXXX")"
check_app(){
  app="$1/枝图.app"
  codesign --verify --deep --strict "$app"
  for binary in "$app/Contents/MacOS/Zhitu" "$app/Contents/Helpers/zhitu-room" "$app/Contents/Helpers/zhitu-speech" "$app/Contents/Helpers/zhitu-agent"; do
    architectures="$(lipo -archs "$binary")"
    [[ " $architectures " == *" arm64 "* && " $architectures " == *" x86_64 "* ]]
  done
  cmp "$app/Contents/Helpers/zhitu-speech" "release/枝图.app/Contents/Helpers/zhitu-speech"
  cmp "$app/Contents/Helpers/zhitu-agent" "release/枝图.app/Contents/Helpers/zhitu-agent"
  cmp "$app/Contents/Resources/Agent.html" "release/枝图.app/Contents/Resources/Agent.html"
  echo "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb  $app/Contents/Resources/ggml-small-q5_1.bin" | shasum -a 256 -c -
  cmp "$app/Contents/Resources/index.html" "release/枝图.html"
  cmp "$app/Contents/Resources/ThirdPartyNotices.txt" "release/第三方许可.txt"
  cmp "$app/Contents/MacOS/Zhitu" "release/枝图.app/Contents/MacOS/Zhitu"
  cmp "$app/Contents/Helpers/zhitu-room" "release/枝图.app/Contents/Helpers/zhitu-room"
}
ditto -x -k "release/枝图-macOS.zip" "$output/app-zip"
check_app "$output/app-zip"
echo "Mac ZIP 内应用、协作服务、架构和签名均已核对。"
mountpoint="$output/disk"
mkdir "$mountpoint"
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$mountpoint" "release/枝图.dmg"
trap 'hdiutil detach -quiet "$mountpoint"' EXIT
check_app "$mountpoint"
test "$(readlink "$mountpoint/Applications")" = /Applications
cmp "$mountpoint/使用说明.html" "release/使用说明.html"
cmp "$mountpoint/第三方许可.txt" "release/第三方许可.txt"
cmp "$mountpoint/示例导图/AI整理示例.xmind" "release/AI整理示例.xmind"
cmp "$mountpoint/示例导图/AI任务更新示例.xmind" "release/AI任务更新示例.xmind"
cmp "$mountpoint/示例导图/AI配图示例.xmind" "release/AI配图示例.xmind"
cmp "$mountpoint/示例导图/AI生成示例.xmind" "release/AI生成示例.xmind"
cmp "$mountpoint/示例导图/读书会示例.xmind" "release/读书会示例.xmind"
cmp "$mountpoint/示例导图/读书会示例-XMind8.xmind" "release/读书会示例-XMind8.xmind"
echo "DMG 安装包内应用、签名、应用程序入口、使用说明和六份示例文件均已核对。"
