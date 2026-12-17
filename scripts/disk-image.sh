#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache
stage="$(mktemp -d "$PWD/.cache/installer.XXXXXX")"
ditto "release/枝图.app" "$stage/枝图.app"
ln -s /Applications "$stage/Applications"
mkdir -p "$stage/示例导图"
cp release/AI任务更新示例.xmind "$stage/示例导图"
cp release/AI整理示例.xmind release/AI配图示例.xmind release/AI生成示例.xmind release/读书会示例.xmind release/读书会示例-XMind8.xmind "$stage/示例导图"
cp release/使用说明.html release/第三方许可.txt "$stage/"
codesign --verify --deep --strict "$stage/枝图.app"
hdiutil create -quiet -format UDZO -fs HFS+ -volname "枝图" -srcfolder "$stage" "$stage.dmg"
hdiutil verify "$stage.dmg"
mv "$stage.dmg" "release/枝图.dmg"
echo "已生成 release/枝图.dmg"
