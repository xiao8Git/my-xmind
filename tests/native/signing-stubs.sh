#!/bin/bash
# Apple tool doubles used only by signing.test.mjs in a temporary directory.
set -euo pipefail
[[ -n "$TEST_CASE" && -d "$RUNNER_TEMP" ]]
[[ -z "${MACOS_CERTIFICATE_PASSWORD:-}${MACOS_CERTIFICATE_P12_BASE64:-}${APPLE_API_KEY_P8_BASE64:-}${APPLE_APP_SPECIFIC_PASSWORD:-}" ]]
last="${!#}"
record() { echo "$*" >> actions; }
case "$(basename "$0")" in
  security)
    case "$1" in
      list-keychains)
        [[ "$2" == -d && "$3" == user ]]
        first='/Users/test/Library/Keychains/login.keychain-db'
        second='/Users/test/Library/Keychains/Extra Keychain.keychain-db'
        if [[ $# == 3 ]]; then
          printf '    "%s"\n' "$first" "$second"
        else
          [[ "$4" == -s && "$5" == "$first" && "$6" == "$second" ]]
          if [[ $# == 7 ]]; then
            [[ -f "$7" && "$7" == "$RUNNER_TEMP"/zhitu-sign.*/zhitu.keychain-db ]]
            printf '%s' "$7" > active-keychain
            record activate
            [[ "$TEST_CASE" != search-failure ]]
          else
            [[ $# == 6 ]]
            rm -f active-keychain
            record restore
          fi
        fi ;;
      create-keychain) touch "$last"; record "$1" ;;
      set-keychain-settings|unlock-keychain|set-key-partition-list) test -f "$last" ;;
      import)
        record import
        test "$(cat "$2")" = test-identity
        [[ "$*" == *'-P dummy p12 password $*'* && "$*" == *'-T /usr/bin/codesign'* ]]
        [[ "$TEST_CASE" != incorrect-password ]] ;;
      find-identity)
        team=ABCDE12345
        if [[ "$TEST_CASE" == wrong-team ]]; then team=OTHER12345; fi
        echo "  1) 1111111111111111111111111111111111111111 \"Developer ID Application: Fixture ($team)\""
        echo "  2) 2222222222222222222222222222222222222222 \"Apple Development: Fixture ($team)\""
        if [[ "$TEST_CASE" == two-identities ]]; then
          echo "  3) 3333333333333333333333333333333333333333 \"Developer ID Application: Second ($team)\""
        fi ;;
      delete-keychain) test -f "$last"; test ! -f active-keychain; record "$1" ;;
      *) exit 31 ;;
    esac ;;
  codesign)
    if [[ "$1" == --verify ]]; then exit 0; fi
    [[ "$*" == *'--timestamp'* && "$*" == *'--sign 1111111111111111111111111111111111111111'* ]]
    [[ -f active-keychain && "$*" == *"--keychain $(cat active-keychain)"* ]]
    [[ "$*" != *'--deep'* ]]
    if [[ "$last" != *.dmg ]]; then [[ "$*" == *'--options runtime'* ]]; fi
    if [[ "$last" == *.app ]]; then [[ "$*" == *'--entitlements mac/Release.entitlements'* ]]; fi
    record "sign $(basename "$last")" ;;
  xcrun)
    case "$1 $2" in
      "notarytool store-credentials")
        [[ "$*" == *'--validate'* && "$*" == *'--keychain '* ]]
        if [[ "$*" == *'--key-id KEY1234567 --issuer '* ]]; then
          [[ "$(cat "$8")" == test-auth-key && "$last" == 03012abc-1212-4aaa-bff1-123abc456def ]]
          record api
        else
          [[ "$*" == *'--apple-id tester@example.invalid --password test-only-app-password --team-id ABCDE12345'* ]]
          record account
        fi
        [[ "$TEST_CASE" != wrong-auth ]] ;;
      "notarytool submit")
        [[ "$*" == *'--wait'* && "$*" == *'--output-format json'* && "$*" == *'--keychain-profile zhitu-notary'* ]]
        [[ "$*" == *'--timeout 30m'* && "$*" == *'--no-progress'* && -f "$3" ]]
        kind="${3##*.}"
        record "submit $kind"
        status=Accepted
        if [[ "$kind" == zip ]]; then
          if unzip -Z1 "$3" | grep -q '枝图.app/ticket'; then exit 17; fi
        fi
        case "$TEST_CASE:$kind" in
          rejected:zip|dmg-rejected:dmg) status=Invalid ;;
          timeout:zip) exit 16 ;;
          failed-command:zip) echo '{"status":"Accepted","id":"00000000-0000-0000-0000-000000000001"}'; exit 1 ;;
          unexpected-response:zip) echo '{"status":"Accepted"}'; exit 0 ;;
        esac
        echo "{\"status\":\"$status\",\"id\":\"00000000-0000-0000-0000-000000000001\"}" ;;
      "notarytool log")
        record log
        echo '{"issues":[{"message":"Invalid signature"}]}' > "$4" ;;
      "stapler staple")
        record "staple ${3##*.}"
        if [[ "$3" == *.app ]]; then printf approved > "$3/ticket"; fi ;;
      "stapler validate")
        record "validate ${3##*.}"
        if [[ "$TEST_CASE" == transient-ticket && ! -f retried ]]; then
          touch retried
          exit 6
        fi
        [[ "$TEST_CASE" != ticket-failure && "$TEST_CASE:${3##*.}" != dmg-ticket-failure:dmg ]] ;;
      *) exit 32 ;;
    esac ;;
  sleep) exit 0 ;;
  *) exit 33 ;;
esac
