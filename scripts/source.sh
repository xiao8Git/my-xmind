#!/bin/bash
# Work from an explicit list, excluding all drafts, tools' caches, builds,
# local settings and the dependency tree.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .cache release
stage="$(mktemp -d "$PWD/.cache/source.XXXXXX")"
name="zhitu-$(node -p 'require("./package.json").version')"
mkdir "$stage/$name"
# Also protect non-Git source trees. Never copy credentials to the staging area.
tar -cf - --exclude='.env*' --exclude='*.[pP]12*' --exclude='*.[pP]8*' --exclude='*.[pP][fF][xX]*' \
  --exclude='*.certSigningRequest' --exclude='*.mobileprovision' --exclude='*.provisionprofile' \
  --exclude='*.[kK][eE][yY]' --exclude='*.[pP][eE][mM]' --exclude='*.keychain*' \
  .github .gitignore .prettierrc.json README.md CHANGELOG.md package.json package-lock.json index.html \
  vite.config.ts tsconfig.json src tests mac collab updater scripts windows/app windows/package*.json \
  windows/*.mjs windows/*.iss windows/*.ico windows/*.cpp windows/*.go windows/*.ps1 |
  tar -xf - -C "$stage/$name"
(
  cd "$stage"
  zip -X -q -r source.zip "$name" -x '*.DS_Store' '*/._*' '*.log' '*/.env*'
  unzip -tq source.zip
)
mv "$stage/source.zip" "release/枝图-源码.zip"
echo '已生成 release/枝图-源码.zip'
