import { describe, expect, test } from 'bun:test'
import { REACHABILITY_TEXT, addableAddresses, urlAt, webhookReachabilityText, withAddress } from '@solus/workspace-ui/components/webhooks/lib/webhook-reachability'

// The editor must say honestly what happens to a request while the host is
// away (docs/plans/webhooks.md §4). A wrong text makes a user trust a URL
// that drops requests.
const cloud = { addresses: ['solus' as const, 'localhost' as const], reach: 'internet' as const }
const linked = (holdWhileOffline: boolean) => ({ holdWhileOffline, linked: true })

describe('webhook reachability text', () => {
  test('a linked host that holds requests says they wait in Solus Cloud', () => {
    expect(webhookReachabilityText(cloud, linked(true))).toBe(REACHABILITY_TEXT.heldWhileOffline)
  })

  test('a cloud machine without holding says requests fail', () => {
    expect(webhookReachabilityText(cloud, linked(false))).toBe('Requests fail while this host is offline.')
  })

  test('a webhook without Solus Cloud, or a host that is not linked, cannot be held; no URL does not depend on the hold setting', () => {
    const direct = { addresses: ['custom' as const], reach: 'internet' as const }
    for (const hold of [true, false]) {
      expect(webhookReachabilityText(direct, linked(hold))).toBe(REACHABILITY_TEXT.direct)
      expect(webhookReachabilityText({ ...cloud, reach: 'none' }, linked(hold))).toBe('This webhook has no URL now. Add an address that this host has.')
    }
    expect(webhookReachabilityText(cloud, { holdWhileOffline: null, linked: false })).toBe(REACHABILITY_TEXT.direct)
  })

  test('a webhook with Solus Cloud whose host settings are not read yet has no text, not a guess', () => {
    expect(webhookReachabilityText(cloud, undefined)).toBeNull()
  })
})

describe('the address list', () => {
  test('adding or removing an address keeps the others, in reach order', () => {
    expect(withAddress({ addresses: ['localhost'] }, 'solus', true)).toEqual(['solus', 'localhost'])
    expect(withAddress({ addresses: ['solus', 'lan', 'localhost'] }, 'lan', false)).toEqual(['solus', 'localhost'])
    expect(addableAddresses({ addresses: ['solus', 'tailscale-funnel', 'custom', 'tailscale-serve', 'tailnet', 'lan'] })).toEqual(['localhost'])
  })

  test('a URL is unknown without the owner read, and null where the host lacks the address', () => {
    const urls = [{ source: 'lan' as const, reach: 'lan' as const, url: null }, { source: 'localhost' as const, reach: 'local' as const, url: 'http://localhost:4000/hooks/w/t' }]
    expect(urlAt(null, 'localhost')).toBeUndefined()
    expect(urlAt(urls, 'lan')).toBeNull()
    expect(urlAt(urls, 'localhost')).toBe('http://localhost:4000/hooks/w/t')
  })
})
