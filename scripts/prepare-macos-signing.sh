#!/bin/bash
# Restore the tested artifacts on a fresh macOS runner. This step has no
# signing credentials and never launches the app or its helpers.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  ""|--check) ;;
  *) echo '用法：prepare-macos-signing.sh [--check]' >&2; exit 2 ;;
esac
mkdir -p .cache
stage="$(mktemp -d "$PWD/.cache/restore.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
for file in release/枝图-{macOS,离线版,源码}.zip; do
  test -f "$file" && test ! -L "$file" || exit 1
  unzip -tq "$file"
done
ditto -x -k release/枝图-macOS.zip "$stage"
ditto -x -k release/枝图-离线版.zip "$stage"
app="$stage/枝图.app"
offline="$stage/枝图离线版"
test -d "$offline" && test -d "$app" || exit 1
# This Swift application includes no symlinked frameworks.
test -z "$(find "$stage" -type l -print -quit)"
cmp mac/Info.plist "$app/Contents/Info.plist"
cmp "$offline/枝图.html" "$app/Contents/Resources/index.html"
cmp "$offline/第三方许可.txt" "$app/Contents/Resources/ThirdPartyNotices.txt"
codesign --verify --deep --strict --all-architectures "$app"
for binary in "$app/Contents/MacOS/Zhitu" "$app/Contents/Helpers"/zhitu-{agent,room,speech,update}; do
  architectures="$(lipo -archs "$binary")"
  [[ " $architectures " == *" arm64 "* && " $architectures " == *" x86_64 "* ]]
done
resources=("$offline"/{枝图.html,第三方许可.txt,使用说明.html,AI任务更新示例.xmind,AI整理示例.xmind,AI配图示例.xmind,AI生成示例.xmind,读书会示例.xmind,读书会示例-XMind8.xmind})
for file in "${resources[@]}"; do test -f "$file"; done
if [[ "${1:-}" != --check ]]; then
  test ! -e release/枝图.app
  mv "$app" release/枝图.app
  cp "${resources[@]}" release/
fi
echo '已核对待签名应用的版本、架构、原始签名和离线资源。'
