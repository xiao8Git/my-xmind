#!/bin/bash
# Run only on the isolated signing runner. No app, installer, package
# manager or dependency hooks run while the signing keychain is unlocked.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
fail() { echo "签名失败，$*" >&2; exit 1; }

# Keep sensitive variables out of subprocess environments.
team="${APPLE_TEAM_ID:-}"
p12="${MACOS_CERTIFICATE_P12_BASE64:-}"
p12_password="${MACOS_CERTIFICATE_PASSWORD:-}"
p8="${APPLE_API_KEY_P8_BASE64:-}"
key_id="${APPLE_API_KEY_ID:-}"
issuer="${APPLE_API_ISSUER_ID:-}"
apple_id="${APPLE_ID:-}"
app_password="${APPLE_APP_SPECIFIC_PASSWORD:-}"
unset APPLE_TEAM_ID MACOS_CERTIFICATE_P12_BASE64 MACOS_CERTIFICATE_PASSWORD
unset APPLE_API_KEY_P8_BASE64 APPLE_API_KEY_ID APPLE_API_ISSUER_ID APPLE_ID APPLE_APP_SPECIFIC_PASSWORD

[[ -n "$p12" ]] || fail '请配置 MACOS_CERTIFICATE_P12_BASE64（含私钥的 Developer ID Application）。'
[[ -n "$p12_password" ]] || fail '请配置 MACOS_CERTIFICATE_PASSWORD。'
[[ "$team" =~ ^[A-Z0-9]{10}$ ]] || fail '请配置 10 位 APPLE_TEAM_ID。'
if [[ -n "$p8$key_id$issuer" ]]; then
  [[ -z "$apple_id$app_password" ]] || fail '公证凭据只能选一种，请移除多余的 Apple 账户或 API 密钥配置。'
  [[ -n "$p8" && "$key_id" =~ ^[A-Za-z0-9]{10,64}$ ]] || fail '请同时配置 APPLE_API_KEY_P8_BASE64 与 APPLE_API_KEY_ID。'
  # Normalize only one unambiguous identifier. Never log its value, or
  # substitute a Team ID or Key ID when a team API key needs its issuer.
  issuer="${issuer//[[:space:]]/}"
  issuer="${issuer//：/:}"
  case "$issuer" in
    IssuerID:*|发行方ID:*|签发者ID:*|颁发者ID:*) issuer="${issuer#*:}" ;;
  esac
  case "$issuer" in
    \"*\"|\'*\'|\{*\}) issuer="${issuer:1:${#issuer}-2}" ;;
  esac
  if [[ "$issuer" =~ ^[0-9a-fA-F]{32}$ ]]; then
    issuer="${issuer:0:8}-${issuer:8:4}-${issuer:12:4}-${issuer:16:4}-${issuer:20:12}"
  fi
  [[ "$issuer" =~ ^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$ ]] ||
    fail '请将 APPLE_API_ISSUER_ID 设为 App Store Connect「用户和访问 → 集成 → 团队密钥」顶部的发行方 ID（Issuer ID，格式 8-4-4-4-12）。'
else
  [[ -n "$apple_id" && -n "$app_password" ]] || fail '请配置团队 API 密钥三项，或同时配置 APPLE_ID 和 APPLE_APP_SPECIFIC_PASSWORD。'
fi

app="$PWD/release/枝图.app"
dmg="$PWD/release/枝图.dmg"
[[ -d "$app" && ! -L "$app" ]] || fail '未找到待签名的应用。'
work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/zhitu-sign.XXXXXXXX")"
keychain="$work/zhitu.keychain-db"
reset_search=(security list-keychains -d user -s)
restore_search=false
finished=false
cleanup() {
  local result=$?
  trap - EXIT
  # Bash 3.2 can report the previous command's zero status to EXIT when
  # expansion fails under nounset. Require both tickets before success.
  if [[ "$finished" != true && "$result" == 0 ]]; then result=1; fi
  if [[ "$restore_search" == true ]]; then
    "${reset_search[@]}" >/dev/null || result=1
  fi
  if [[ -f "$keychain" ]]; then
    security delete-keychain "$keychain" >/dev/null || result=1
  fi
  rm -rf -- "$work" || result=1
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

printf '%s' "$p12" | base64 -D > "$work/identity.p12" || fail '证书 Base64 无效。'
unset p12
[[ -s "$work/identity.p12" ]] || fail '证书文件为空。'
# Even with codesign --keychain, macOS needs the signing keychain in the
# user search list. Preserve each original path as a separate argument.
security list-keychains -d user > "$work/original-keychains"
keychain_line='^[[:space:]]*"(/[^"]+)"[[:space:]]*$'
while IFS= read -r line; do
  [[ "$line" =~ $keychain_line ]] || fail '无法读取原钥匙串搜索列表。'
  reset_search+=("${BASH_REMATCH[1]}")
done < "$work/original-keychains"
kc_password="$(openssl rand -hex 32)"
security create-keychain -p "$kc_password" "$keychain"
restore_search=true
"${reset_search[@]}" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$kc_password" "$keychain"
security import "$work/identity.p12" -k "$keychain" -f pkcs12 -P "$p12_password" -x -T /usr/bin/codesign >/dev/null ||
  fail '无法导入 .p12，请检查导出密码及证书私钥。'
unset p12_password
rm -f "$work/identity.p12"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kc_password" "$keychain" >/dev/null
unset kc_password

# Use a fingerprint only if one trusted signing identity matches this team.
identity="$(security find-identity -v -p codesigning "$keychain" |
  awk -v team="$team" '/"Developer ID Application: / && index($0, "(" team ")\"") {print $2}')"
[[ "$identity" =~ ^[a-fA-F0-9]{40}$ ]] || fail '请导入一份有效的 Developer ID Application 证书和配套私钥，并核对 Team ID、有效期及证书链。'

profile=zhitu-notary
if [[ -n "$p8" ]]; then
  printf '%s' "$p8" | base64 -D > "$work/AuthKey.p8" || fail 'API 私钥 Base64 无效。'
  [[ -s "$work/AuthKey.p8" ]] || fail 'API 私钥文件为空。'
  credentials=(--key "$work/AuthKey.p8" --key-id "$key_id" --issuer "$issuer")
else
  credentials=(--apple-id "$apple_id" --password "$app_password" --team-id "$team")
fi
xcrun notarytool store-credentials "$profile" --keychain "$keychain" --validate "${credentials[@]}" >/dev/null ||
  fail 'Apple 未能验证公证凭据，请检查密钥所属团队或账户专用密码。'
unset p8 key_id issuer apple_id app_password credentials
notary_auth=(--keychain "$keychain" --keychain-profile "$profile")
sign=(--force --sign "$identity" --keychain "$keychain" --timestamp)

notarize() {
  local input="$1" target="$2" label="$3" status submission rc=0 attempt
  echo "正在提交 $label 给 Apple 公证。"
  xcrun notarytool submit "$input" "${notary_auth[@]}" --wait --timeout 30m --output-format json --no-progress \
    > "$work/result.json" || rc=$?
  submission="$(jq -r '.id // empty' "$work/result.json" 2>/dev/null || true)"
  status="$(jq -r '.status // empty' "$work/result.json" 2>/dev/null || true)"
  [[ "$submission" =~ ^[a-fA-F0-9]{8}-([a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$ ]] ||
    fail "$label 未返回有效的公证提交编号，请检查上传或认证错误。"
  printf '%s 公证编号 %s，状态 %s。\n' "$label" "$submission" "${status:-未知}"
  if [[ $rc != 0 || "$status" != Accepted ]]; then
    if xcrun notarytool log "$submission" "$work/issues.json" "${notary_auth[@]}"; then
      jq -c '.issues[]? | {severity, path, architecture, message}' "$work/issues.json" >&2 || true
    fi
    fail "$label 尚未通过 Apple 公证，停止生成发布包。"
  fi
  # A newly issued ticket can take a moment to become available.
  for attempt in 1 2 3; do
    if xcrun stapler staple "$target" && xcrun stapler validate "$target"; then
      return 0
    fi
    if [[ $attempt != 3 ]]; then sleep 15; fi
  done
  fail "$label 的公证票据未能附加或验证。"
}

# Sign nested code inside out. Only the GUI needs microphone access.
for helper in "$app/Contents/Helpers"/zhitu-{speech,room,agent,update}; do
  codesign "${sign[@]}" --options runtime --identifier "app.zhitu.mindmap.$(basename "$helper")" "$helper"
  codesign --verify --strict --all-architectures "$helper"
done
codesign "${sign[@]}" --options runtime --entitlements mac/Release.entitlements "$app"
codesign --verify --deep --strict --all-architectures "$app"

# ZIP files cannot carry a ticket. Staple the app and regenerate its ZIP
# before putting precisely the same app into the signed disk image.
umask 022
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/submit.zip"
notarize "$work/submit.zip" "$app" '应用'
ditto -c -k --sequesterRsrc --keepParent "$app" "$work/stapled.zip"
mv "$work/stapled.zip" release/枝图-macOS.zip
bash scripts/disk-image.sh
codesign "${sign[@]}" --identifier app.zhitu.mindmap.dmg "$dmg"
codesign --verify --strict "$dmg"
notarize "$dmg" "$dmg" 'DMG'
echo '应用和磁盘映像均已通过 Apple 公证并附加票据。'
finished=true
