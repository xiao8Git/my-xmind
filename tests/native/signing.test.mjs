// Offline contract tests. The private PATH replaces all Apple services.
// Use real ZIPs so the test can distinguish an unstapled upload from the
// final copy and check that the DMG receives the same stapled application.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync, spawnSync } from 'node:child_process'

const base64 = (s) => Buffer.from(s).toString('base64')
const common = {
  MACOS_CERTIFICATE_P12_BASE64: base64('test-identity'),
  MACOS_CERTIFICATE_PASSWORD: 'dummy p12 password $*',
  APPLE_TEAM_ID: 'ABCDE12345',
}
const api = {
  APPLE_API_KEY_P8_BASE64: base64('test-auth-key'),
  APPLE_API_KEY_ID: 'KEY1234567',
  APPLE_API_ISSUER_ID: '03012abc-1212-4aaa-bff1-123abc456def',
}
const account = {
  APPLE_ID: 'tester@example.invalid',
  APPLE_APP_SPECIFIC_PASSWORD: 'test-only-app-password',
}

function run(t, secrets, scenario = 'ok', locale = 'en_US.UTF-8') {
  const dir = mkdtempSync(join(tmpdir(), 'zhitu signing '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = (name) => join(dir, name)
  for (const folder of ['scripts', 'release/枝图.app/Contents/Helpers', 'mac', 'bin', 'temp'])
    mkdirSync(at(folder), { recursive: true })
  copyFileSync('scripts/sign-macos.sh', at('scripts/sign-macos.sh'))
  copyFileSync('mac/Release.entitlements', at('mac/Release.entitlements'))
  writeFileSync(at('release/枝图.app/Contents/Info.plist'), 'fixture')
  for (const tool of ['security', 'codesign', 'xcrun', 'sleep']) symlinkSync('commands', at('bin/' + tool))
  copyFileSync('tests/native/signing-stubs.sh', at('bin/commands'))
  writeFileSync(
    at('scripts/disk-image.sh'),
    'set -eu\ncat "release/枝图.app/ticket" > release/枝图.dmg\necho disk >> actions\n',
  )
  const { status, stdout, stderr, error } = spawnSync('/bin/bash', ['scripts/sign-macos.sh'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      PATH: at('bin') + ':/usr/bin:/bin:/usr/sbin:/sbin',
      RUNNER_TEMP: at('temp'),
      TEST_CASE: scenario,
      LC_ALL: locale,
      ...secrets,
    },
  })
  if (error) throw error
  const log = stdout + stderr
  const actions = readdirSync(dir).includes('actions')
    ? readFileSync(at('actions'), 'utf8').trim().split('\n')
    : []
  for (const value of Object.values(secrets))
    if (value) assert.ok(!log.includes(value), 'credential appeared in logs')
  assert.deepEqual(readdirSync(at('temp')), [], 'keychain or credentials left behind')
  if (actions.includes('create-keychain')) assert.deepEqual(actions.slice(-2), ['restore', 'delete-keychain'])
  return { status, log, actions, at }
}
test('missing, incomplete, ambiguous and malformed credentials fail before import', (t) => {
  for (const secrets of [
    {},
    common,
    { ...common, APPLE_API_KEY_ID: api.APPLE_API_KEY_ID },
    { ...common, ...api, APPLE_TEAM_ID: 'bad-team' },
    { ...common, ...api, APPLE_API_ISSUER_ID: 'invalid' },
    { ...common, ...api, APPLE_API_ISSUER_ID: common.APPLE_TEAM_ID },
    { ...common, ...api, APPLE_API_ISSUER_ID: api.APPLE_API_KEY_ID },
    { ...common, ...api, APPLE_API_ISSUER_ID: api.APPLE_API_ISSUER_ID + ' extra' },
    { ...common, ...api, APPLE_API_ISSUER_ID: api.APPLE_API_ISSUER_ID.repeat(2) },
    { ...common, ...account, ...api },
    { ...common, ...account, APPLE_APP_SPECIFIC_PASSWORD: '' },
  ]) {
    const { status, actions } = run(t, secrets)
    assert.notEqual(status, 0)
    assert.deepEqual(actions, [])
  }
})
test('copy formatting on a single Issuer ID is normalized before calling notarytool', (t) => {
  const id = api.APPLE_API_ISSUER_ID
  for (const input of [
    '  ' + id + '\r\n',
    '"' + id + '"',
    '{' + id + '}',
    id.replaceAll('-', ''),
    'Issuer ID: ' + id,
    '发行方 ID：' + id,
  ]) {
    const { status, log, actions } = run(t, { ...common, ...api, APPLE_API_ISSUER_ID: input })
    assert.equal(status, 0, log)
    assert.ok(actions.includes('api'))
    assert.ok(!log.includes(id))
  }
})

for (const [method, credentials, locale] of [
  ['api', api, 'en_US.UTF-8'],
  ['api', api, 'zh_CN.UTF-8'],
  ['account', account, 'C'],
]) {
  test(
    method + ' ' + locale + ' signs nested code, staples the app before rebuilding ZIP and DMG, then staples DMG',
    (t) => {
      const { status, log, actions, at } = run(t, { ...common, ...credentials }, 'ok', locale)
      assert.equal(status, 0, log)
      for (const name of ['应用', 'DMG'])
        assert.ok(log.includes(name + ' 公证编号 00000000-0000-0000-0000-000000000001，状态 Accepted。'), log)
      assert.ok(log.includes('均已通过 Apple 公证并附加票据'), log)
      assert.deepEqual(actions, [
        'create-keychain',
        'activate',
        'import',
        method,
        'sign zhitu-speech',
        'sign zhitu-room',
        'sign zhitu-agent',
        'sign zhitu-update',
        'sign 枝图.app',
        'submit zip',
        'staple app',
        'validate app',
        'disk',
        'sign 枝图.dmg',
        'submit dmg',
        'staple dmg',
        'validate dmg',
        'restore',
        'delete-keychain',
      ])
      execFileSync('/usr/bin/ditto', ['-x', '-k', at('release/枝图-macOS.zip'), at('unzipped')])
      assert.equal(readFileSync(at('unzipped/枝图.app/ticket'), 'utf8'), 'approved')
      assert.equal(readFileSync(at('release/枝图.dmg'), 'utf8'), 'approved')
    },
  )
}
test('a temporarily unavailable ticket is retried before creating the disk image', (t) => {
  const { status, actions, log } = run(t, { ...common, ...api }, 'transient-ticket')
  assert.equal(status, 0, log)
  assert.deepEqual(
    actions.filter((name) => name.startsWith('validate')),
    ['validate app', 'validate app', 'validate dmg'],
  )
  assert.ok(actions.lastIndexOf('validate app') < actions.indexOf('disk'))
})

for (const [scenario, last, forbidden] of [
  ['search-failure', 'activate', 'import'],
  ['wrong-team', 'import', 'api'],
  ['two-identities', 'import', 'api'],
  ['incorrect-password', 'import', 'api'],
  ['wrong-auth', 'api', 'sign zhitu-speech'],
  ['rejected', 'log', 'staple app'],
  ['failed-command', 'log', 'staple app'],
  ['timeout', 'submit zip', 'staple app'],
  ['unexpected-response', 'submit zip', 'staple app'],
  ['ticket-failure', 'validate app', 'disk'],
  ['dmg-rejected', 'log', 'staple dmg'],
  ['dmg-ticket-failure', 'validate dmg', 'log'],
]) {
  test(scenario + ' stops publication and removes sensitive files', (t) => {
    const { status, actions, log } = run(t, { ...common, ...api }, scenario)
    assert.notEqual(status, 0)
    assert.equal(actions.at(-3), last, log)
    assert.ok(!actions.includes(forbidden))
    assert.ok(!log.includes('均已通过 Apple 公证并附加票据'))
    if (last === 'log') assert.match(log, /Invalid signature/)
  })
}
