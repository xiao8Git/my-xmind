#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
cache="$PWD/.cache/speech"
src="$cache/whisper.cpp"
model="$cache/ggml-small-q5_1.bin"
hash="ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"
rev="96ec4d9823e9d0211944172da35f9f29134af990"
mkdir -p "$cache"
if [[ ! -d "$src/.git" ]]; then
  git clone --depth 1 --branch v1.9.6 https://github.com/ggml-org/whisper.cpp "$src"
fi
[[ "$(git -C "$src" rev-parse HEAD)" == "$rev" ]] || { echo "whisper.cpp 版本不符" >&2; exit 1; }
if [[ ! -f "$model" ]]; then
  curl --fail --location --retry 2 --proto '=https' --proto-redir '=https' \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin -o "$model.partial"
  echo "$hash  $model.partial" | shasum -a 256 -c -
  mv "$model.partial" "$model"
fi
echo "$hash  $model" | shasum -a 256 -c -
for arch in arm64 x86_64; do
  out="$cache/build-$arch"
  cmake -S scripts/speech -B "$out" -DWHISPER_SRC="$src" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$arch" -DCMAKE_OSX_DEPLOYMENT_TARGET=13.0 \
    -DCMAKE_SYSTEM_PROCESSOR="$arch" -DCMAKE_SYSTEM_NAME=Darwin
  cmake --build "$out" --config Release --target zhitu-speech --parallel 3
done
lipo -create "$cache/build-arm64/zhitu-speech" "$cache/build-x86_64/zhitu-speech" -output "$cache/zhitu-speech"
if otool -L "$cache/zhitu-speech" | grep -E '^[[:space:]]' | grep -Ev '^[[:space:]]+/(usr/lib|System/Library)/'; then
  echo '转写工具存在外部动态库依赖。' >&2
  exit 1
fi
echo "本机语音转写已就绪。"
