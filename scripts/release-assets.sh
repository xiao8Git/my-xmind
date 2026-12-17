#!/bin/bash
# Keep CI outputs separate from any local previews, drafts and prior releases.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache
stage="$(mktemp -d "$PWD/.cache/downloads.XXXXXX")"
cp release/枝图.dmg "$stage/Zhitu-macOS-universal.dmg"
cp release/枝图-macOS.zip "$stage/Zhitu-macOS-universal.zip"
cp release/枝图-离线版.zip "$stage/Zhitu-offline.zip"
cp release/枝图-源码.zip "$stage/Zhitu-source.zip"
(
  cd "$stage"
  for zip in *.zip; do unzip -tq "$zip"; done
  shasum -a 256 *.dmg *.zip > SHA256SUMS.txt
  shasum -a 256 -c SHA256SUMS.txt
)
if [[ -e .cache/packages ]]; then
  previous="$(mktemp -d "$PWD/.cache/previous.XXXXXX")"
  mv .cache/packages "$previous/"
fi
mv "$stage" .cache/packages
