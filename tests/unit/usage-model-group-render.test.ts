import { expect, mock, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { compile } from 'svelte/compiler'
import { render } from 'svelte/server'
import { buildUsageOverview, groupUsageWindowsByModelGroup } from '@solus/client-core/usage-limits'

Bun.plugin({
  name: 'usage model group test renderer',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]Usage(ModelGroupPanel|QuotaChart|ResetTimer)\.svelte$/ }, ({ path }) => ({
      contents: compile(readFileSync(path, 'utf8'), { generate: 'server' }).js.code,
      loader: 'js',
    }))
  },
})

// The gauge wrapper renders its accessible value without a browser layout.
mock.module('layerchart', () => ({
  Bar: () => {}, Chart: () => {}, Rule: () => {}, Svg: () => {}, Tooltip: { Root: () => {} },
}))

test('Gemini shows separate session and weekly meters even when the session quota is full', async () => {
  const { default: Panel } = await import('@solus/workspace-ui/components/settings/usage/UsageModelGroupPanel.svelte')
  const now = Date.now()
  const overview = buildUsageOverview([{
    serverId: 'host', label: 'Mac mini', connected: true, state: 'ready',
    snapshots: [{
      provider: 'antigravity', fiveHour: null, weekly: null, planType: null, fetchedAt: now, stale: false,
      usageMode: 'subscription',
      modelGroups: [{
        id: 'gemini', label: 'Gemini',
        fiveHour: { usedPercent: 0, resetsAt: null, resetsLabel: null },
        weekly: { usedPercent: 49, resetsAt: now + 5 * 24 * 60 * 60_000, resetsLabel: null },
      }],
    }],
  }], now)
  const [section] = groupUsageWindowsByModelGroup(overview.providers[0]!.windows)
  const { body } = render(Panel, { props: { section: section!, providerLabel: 'Google Antigravity', displayMode: 'used' } })

  expect(body.match(/role="progressbar"/g)).toHaveLength(2)
  expect(body).toContain('aria-label="Google Antigravity, Gemini, Session, 0% used"')
  expect(body).toContain('aria-label="Google Antigravity, Gemini, Weekly, 49% used"')
  expect(body).toContain('resets in')

  const remaining = render(Panel, { props: { section: section!, providerLabel: 'Google Antigravity', displayMode: 'remaining' } }).body
  expect(remaining).toContain('aria-label="Google Antigravity, Gemini, Weekly, 51% left"')
})
