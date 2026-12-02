import { expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOST_LOGIN_SEAT } from '@solus/contracts/seats'
import { agentExecutables } from '@solus/server/cli-env'
import { AcpBackend } from '@solus/server/execution/agents/acp/acp-backend'
import { ANTIGRAVITY_SIGN_IN_FILE } from '@solus/server/execution/agents/acp/antigravity-auth'
import { antigravityAgent } from '@solus/server/execution/agents/acp/antigravity'
import { parseAntigravityUsage, readAntigravityUsageLimits } from '@solus/server/execution/agents/acp/antigravity-usage'
import { UsageLimitsStore } from '@solus/server/usage/usage-store'

const reset = '2099-01-01T00:00:00Z'
const quota = JSON.stringify({
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        { name: 'Gemini Models', buckets: [
          { id: 'gemini-5h', window: '5h', remaining_fraction: 0.75, reset_time: reset },
          { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1, reset_time: reset },
        ] },
        { name: 'Claude and GPT models', buckets: [
          { id: '3p-weekly', window: 'weekly', remaining_fraction: 0, reset_time: reset },
        ] },
      ],
    },
  },
})

test('reads separate model-group windows and keeps unknown resets empty', () => {
  expect(parseAntigravityUsage(quota)).toEqual([
    { id: 'gemini', label: 'Gemini', fiveHour: { usedPercent: 25, resetsAt: Date.parse(reset), resetsLabel: null }, weekly: { usedPercent: 0, resetsAt: null, resetsLabel: null } },
    { id: '3p', label: 'Claude & GPT', fiveHour: null, weekly: { usedPercent: 100, resetsAt: Date.parse(reset), resetsLabel: null } },
  ])
  expect(() => parseAntigravityUsage('{"status":"ERROR"}')).toThrow()
  expect(() => parseAntigravityUsage(quota.replace('0.75', '1.75'))).toThrow()
})

test.skipIf(process.platform === 'win32')('reads a managed CLI snapshot without turning a spent group into a provider limit', async () => {
  const root = agentExecutables.agy.root
  const release = join(root, 'releases', 'usage-test')
  const profile = join(root, 'profile')
  mkdirSync(release, { recursive: true })
  mkdirSync(profile, { recursive: true })
  const selectVersion = (version: string) => writeFileSync(join(root, 'current.json'), JSON.stringify({ release: 'usage-test', binary: 'antigravity', version }))
  writeFileSync(join(profile, ANTIGRAVITY_SIGN_IN_FILE), JSON.stringify({ method: 'oauth-personal', verifiedAt: 1 }))
  writeFileSync(join(release, 'antigravity'), [
    '#!/bin/sh',
    '[ "$#" = 2 ] && [ "$1" = "usage" ] && [ "$2" = "--json" ] || exit 2',
    '[ "$GEMINI_HOME" = "$TMPDIR/profile" ] && [ "$TMPDIR" -ef . ] || exit 1',
    '[ -z "${SSH_CONNECTION:-}" ] || exit 2',
    `printf '%s\\n' '${quota}'`,
  ].join('\n'), { mode: 0o700 })
  const seat = { seat: HOST_LOGIN_SEAT, provider: 'antigravity', home: profile } as const
  selectVersion('1.5.21')
  expect(await readAntigravityUsageLimits(seat)).toBeNull()

  selectVersion('1.5.22')
  const backend = new AcpBackend({ agent: antigravityAgent, historyDirectory: join(root, 'history') })
  const limits = await backend.readUsageLimits?.(seat)
  expect(limits?.modelGroups).toEqual(parseAntigravityUsage(quota))
  if (!limits) throw new Error('Expected a quota snapshot')
  const store = new UsageLimitsStore()
  store.apply(limits)
  expect(store.spentUntil('antigravity')).toBeNull()
  expect(store.resetsAtFor('antigravity', 10_080)).toBeNull()

  const member = { kind: 'user', userId: { kind: 'account', accountId: 'bob' } } as const
  expect(await readAntigravityUsageLimits({ seat: member, provider: 'antigravity', home: profile })).toBeNull()
  writeFileSync(join(release, 'antigravity'), '#!/bin/sh\necho "Error: Please sign in to view account usage. Launch the CLI without arguments to sign in." >&2\nexit 1\n')
  expect(await readAntigravityUsageLimits(seat)).toMatchObject({ usageMode: 'signed_out' })
  writeFileSync(join(release, 'antigravity'), '#!/bin/sh\necho "Quota service unavailable" >&2\nexit 1\n')
  await expect(readAntigravityUsageLimits(seat)).rejects.toThrow('Antigravity could not read subscription limits.')

  mkdirSync(join(profile, 'antigravity-acp'))
  writeFileSync(join(profile, 'antigravity-acp', 'antigravity-oauth-token'), 'fixture')
  expect(await readAntigravityUsageLimits(seat)).toBeNull()
  writeFileSync(join(profile, ANTIGRAVITY_SIGN_IN_FILE), JSON.stringify({ method: 'gemini-api-key', apiKey: 'test-key' }))
  expect(await readAntigravityUsageLimits(seat))
    .toMatchObject({ usageMode: 'api' })
})
