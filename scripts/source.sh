#!/bin/bash
# Work from an explicit list, excluding all drafts, tools' caches, builds,
# local settings and the dependency tree.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache release
stage="$(mktemp -d "$PWD/.cache/source.XXXXXX")"
name="zhitu-$(node -p 'require("./package.json").version')"
mkdir "$stage/$name"
cp -R .github .gitignore .prettierrc.json README.md package.json package-lock.json index.html \
  vite.config.ts tsconfig.json src tests mac collab scripts "$stage/$name/"
mkdir "$stage/$name/windows"
cp -R windows/app windows/package*.json windows/*.mjs windows/*.iss windows/*.ico windows/*.cpp windows/*.go windows/*.ps1 "$stage/$name/windows/"
(
  cd "$stage"
  zip -X -q -r source.zip "$name" -x '*.DS_Store' '*/._*' '*.log' '*/.env*'
  unzip -tq source.zip
)
mv "$stage/source.zip" "release/枝图-源码.zip"
echo '已生成 release/枝图-源码.zip'
