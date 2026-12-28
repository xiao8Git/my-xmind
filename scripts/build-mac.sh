#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export GOCACHE="$PWD/.cache/go"
export CGO_ENABLED=0
export GOOS=darwin
mkdir -p release .cache/swift .cache/Zhitu.iconset
assets=release
if [[ "${1:-}" == "--check" && "${ZHITU_STAGE:-}" == "1" ]]; then assets=.cache/preview; fi
if [[ ! -f "$assets/枝图.html" ]]; then
  echo '请先运行 npm run build' >&2
  exit 1
fi
if [[ ! -f .cache/Zhitu.icns || scripts/AppIcon.swift -nt .cache/Zhitu.icns ]]; then
  swiftc -module-cache-path .cache/swift scripts/AppIcon.swift -o .cache/icon
  .cache/icon .cache/Zhitu.iconset
  iconutil --convert icns .cache/Zhitu.iconset --output .cache/Zhitu.icns
fi
flags=(-swift-version 5 -parse-as-library -module-cache-path .cache/swift)
swift_sources=(mac/*.swift)
if [[ "${1:-}" == "--check" ]]; then
  dest=".cache/Check.app"
  flags+=(-D CHECK_APP)
  swift_sources+=(tests/native/Check.swift)
else
  stage="$(mktemp -d "$PWD/.cache/desktop.XXXXXX")"
  dest="$stage/枝图.app"
  flags+=(-O)
fi
version="$(plutil -extract CFBundleShortVersionString raw mac/Info.plist)"
build_updater() {
  # Use the system renamex_np(RENAME_SWAP) for atomic replacement on APFS.
  (cd updater && GOARCH="$1" CGO_ENABLED=1 CC=clang CGO_CFLAGS="-mmacosx-version-min=13.0" \
    CGO_LDFLAGS="-mmacosx-version-min=13.0" go build -trimpath \
    -ldflags="-s -w -X main.buildVersion=$version" -o "../.cache/update-$1" .)
}
bash scripts/speech.sh
node scripts/agent-page.mjs
agent_sources=(mac/agent/*.swift .cache/agent/Version.swift)
contents="$dest/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$contents/Helpers"
cp mac/Info.plist "$contents/Info.plist"
cp .cache/Zhitu.icns "$contents/Resources/Zhitu.icns"
cp .cache/speech/ggml-small-q5_1.bin "$contents/Resources/"
cp .cache/speech/zhitu-speech "$contents/Helpers/"
cp .cache/agent/Agent.html "$contents/Resources/"
cp "$assets/枝图.html" "$contents/Resources/index.html"
if [[ -f "$assets/第三方许可.txt" ]]; then
  cp "$assets/第三方许可.txt" "$contents/Resources/ThirdPartyNotices.txt"
fi
if [[ "${1:-}" == "--check" ]]; then
  plutil -replace CFBundleIdentifier -string "app.zhitu.check" "$contents/Info.plist"
  plutil -remove CFBundleDocumentTypes "$contents/Info.plist"
  plutil -remove UTImportedTypeDeclarations "$contents/Info.plist"
  swiftc "${flags[@]}" -target "$(uname -m)-apple-macosx13.0" "${swift_sources[@]}" -o "$contents/MacOS/Zhitu"
  swiftc "${flags[@]}" -target "$(uname -m)-apple-macosx13.0" "${agent_sources[@]}" -o "$contents/Helpers/zhitu-agent"
  arch="$(uname -m)"
  if [[ "$arch" == "x86_64" ]]; then arch=amd64; fi
  build_updater "$arch"
  cp ".cache/update-$arch" "$contents/Helpers/zhitu-update"
  (cd collab && go build -trimpath -ldflags='-s -w' -o ../.cache/Check.app/Contents/Helpers/zhitu-room .)
else
  for arch in arm64 x86_64; do
    swiftc "${flags[@]}" -target "$arch-apple-macosx13.0" "${swift_sources[@]}" -o ".cache/Zhitu-$arch"
    swiftc "${flags[@]}" -target "$arch-apple-macosx13.0" "${agent_sources[@]}" -o ".cache/agent/zhitu-agent-$arch"
    goarch=$arch
    if [[ "$arch" == "x86_64" ]]; then goarch=amd64; fi
    build_updater "$goarch"
    (cd collab && GOARCH="$goarch" go build -trimpath -ldflags='-s -w' -o "../.cache/room-$arch" .)
  done
  lipo -create .cache/Zhitu-arm64 .cache/Zhitu-x86_64 -output "$contents/MacOS/Zhitu"
  lipo -create .cache/update-arm64 .cache/update-amd64 -output "$contents/Helpers/zhitu-update"
  lipo -create .cache/room-arm64 .cache/room-x86_64 -output "$contents/Helpers/zhitu-room"
  lipo -create .cache/agent/zhitu-agent-arm64 .cache/agent/zhitu-agent-x86_64 -output "$contents/Helpers/zhitu-agent"
fi
plutil -lint "$contents/Info.plist"
codesign --force --sign - "$contents/Helpers/zhitu-speech"
codesign --force --sign - "$contents/Helpers/zhitu-room"
codesign --force --sign - "$contents/Helpers/zhitu-agent"
codesign --force --sign - "$contents/Helpers/zhitu-update"
codesign --force --sign - "$dest"
codesign --verify --deep --strict "$dest"
if [[ "${1:-}" != "--check" ]]; then
  ditto -c -k --sequesterRsrc --keepParent "$dest" "$stage/枝图-macOS.zip"
  swiftc -module-cache-path .cache/swift scripts/install-bundle.swift -o .cache/install-bundle
  .cache/install-bundle "$dest" "release/枝图.app"
  dest="release/枝图.app"
  mv "$stage/枝图-macOS.zip" "release/枝图-macOS.zip"
fi
echo "已构建 $dest"
