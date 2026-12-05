import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { OnePasswordItemSummary, VaultItem } from '@solus/contracts/vault-items'
import { vaultItemSaveRequestSchema } from '@solus/contracts/vault-items'
import type { ParsedVaultItem } from '@solus/client-core/vault-import'
import { ROUTES } from '@solus/workspace-ui/contexts/workspace/routing/route-registry'
import { settingsHostPage } from '../../packages/workspace-ui/src/components/settings/lib/settings-scope'
import { settingsSectionLoaders } from '../../packages/workspace-ui/src/components/settings/lib/settings-section-loaders'
import { vaultSearchWords } from '../../packages/workspace-ui/src/components/settings/lib/settings-search-data'
import { wordsMatch } from '../../packages/workspace-ui/src/components/settings/lib/settings-search'
import { fieldDraft, itemDraft, itemSaveRequest } from '../../packages/workspace-ui/src/components/vault/lib/vault-item-form'
import { chosenItems, defaultSelection, importGroups, importResultText } from '../../packages/workspace-ui/src/components/vault/lib/vault-import-selection'
import { filterOnePasswordItems, onePasswordStateText, protectionText, usedByText } from '../../packages/workspace-ui/src/components/vault/lib/vault-copy'

/** Settings → Vault (docs/plans/password-vault.md §10): the tab, its entry points, and the rules of its forms. */

// settings-commands imports rune modules; the test runs them as plain values.
const previousState = (globalThis as unknown as { $state?: unknown }).$state
let vaultCommands: typeof import('../../packages/workspace-ui/src/components/settings/lib/settings-commands')['vaultCommands']

beforeAll(async () => {
  ;(globalThis as unknown as { $state: unknown }).$state = <T>(value: T) => value
  ;({ vaultCommands } = await import('../../packages/workspace-ui/src/components/settings/lib/settings-commands'))
})

afterAll(() => {
  if (previousState === undefined) delete (globalThis as unknown as { $state?: unknown }).$state
  else (globalThis as unknown as { $state: unknown }).$state = previousState
})

function savedItem(overrides: Partial<VaultItem> = {}): VaultItem {
  return {
    id: 'item-1', name: 'GitHub', kind: 'saved', fieldNames: ['username', 'password'], alwaysAllowAgents: false,
    source: 'manual', reference: null, usedBy: [], createdAt: 1, updatedAt: 1, ...overrides,
  }
}

function parsed(name: string, group: string | null, archived = false): ParsedVaultItem {
  return { name, group, archived, fields: [{ name: 'password', value: `${name}-value` }] }
}

describe('the Vault tab', () => {
  test('is a route, has a section, and needs one server: the vault belongs to the owner of one host', () => {
    expect(ROUTES.settings.parse('vault')).toEqual({ tab: 'vault', projectCwd: undefined })
    expect(ROUTES.settings.serialize({ tab: 'vault' })).toBe('vault')
    expect(typeof settingsSectionLoaders.vault).toBe('function')
    expect(settingsHostPage('vault')).toBe('one-server')
  })

  test('Settings search and the palette find it', () => {
    expect(wordsMatch('1password', vaultSearchWords)).toBe(true)
    expect(wordsMatch('api key', vaultSearchWords)).toBe(true)
    const opened: string[] = []
    const [command] = vaultCommands({ showSettings: (tab) => { opened.push(tab) } })
    expect(command?.label).toBe('Open vault settings')
    command?.run?.()
    expect(opened).toEqual(['vault'])
  })
})

describe('the item form', () => {
  // WHY: the client never has the saved values. An edit that sends fields would replace them with empty ones.
  test('an edit with all values empty keeps the saved values: it sends no fields', () => {
    const item = savedItem()
    const draft = itemDraft(item)
    expect(draft.fields.map((field) => [field.name, field.value])).toEqual([['username', ''], ['password', '']])
    draft.name = 'GitHub work'
    expect(itemSaveRequest(draft, item)).toEqual({ request: { id: 'item-1', name: 'GitHub work' } })
  })

  test('an edit with values replaces all fields, and needs a value for each', () => {
    const item = savedItem()
    const draft = itemDraft(item)
    draft.fields[1]!.value = 'new-password'
    expect(itemSaveRequest(draft, item)).toEqual({ error: 'Enter a value for each field, or leave all values empty to keep them.' })
    draft.fields[0]!.value = 'ada'
    const result = itemSaveRequest(draft, item)
    expect(result).toEqual({ request: { id: 'item-1', name: 'GitHub', fields: [{ name: 'username', value: 'ada' }, { name: 'password', value: 'new-password' }] } })
    if ('request' in result) expect(vaultItemSaveRequestSchema.safeParse(result.request).success).toBe(true)
  })

  test('changed field names with no values cannot keep the values, so the form asks for them', () => {
    const item = savedItem()
    const draft = itemDraft(item)
    draft.fields.push(fieldDraft('token'))
    expect(itemSaveRequest(draft, item)).toEqual({ error: 'To change the fields, enter a value for each field.' })
  })

  test('a new item needs a name, a value for each field, and unique field names', () => {
    const draft = itemDraft(null)
    expect(draft.fields.map((field) => field.name)).toEqual(['password'])
    expect(itemSaveRequest(draft, null)).toEqual({ error: 'Enter a name.' })
    draft.name = 'Stripe'
    expect(itemSaveRequest(draft, null)).toEqual({ error: 'Enter a value for each field.' })
    draft.fields[0]!.value = 'sk_test'
    draft.fields.push(fieldDraft('Password', 'other'))
    expect(itemSaveRequest(draft, null)).toEqual({ error: 'Two fields have the same name.' })
    draft.fields.pop()
    expect(itemSaveRequest(draft, null)).toEqual({ request: { name: 'Stripe', fields: [{ name: 'password', value: 'sk_test' }] } })
  })

  test('a linked item changes only its name: its values stay in 1Password', () => {
    const item = savedItem({ kind: 'linked', reference: 'op://v/i', source: '1password-link' })
    const draft = itemDraft(item)
    draft.fields[0]!.value = 'ignored'
    expect(itemSaveRequest(draft, item)).toEqual({ request: { id: 'item-1', name: 'GitHub' } })
  })
})

describe('the import list', () => {
  const items = [parsed('A', 'Work'), parsed('B', null), parsed('C', 'Personal', true), parsed('D', 'Work')]

  // WHY: an archived item is one the person put away; importing it by default fills the vault with old credentials.
  test('archived items start unchecked; the rest start checked', () => {
    expect(defaultSelection(items)).toEqual([0, 1, 3])
  })

  test('groups follow the file, and items with no group come last', () => {
    expect(importGroups(items)).toEqual([
      { label: 'Work', indexes: [0, 3] },
      { label: 'Personal', indexes: [2] },
      { label: 'Other items', indexes: [1] },
    ])
  })

  test('only the checked items go to the host, without the client-only group and archived facts', () => {
    expect(chosenItems(items, new Set([3, 0]))).toEqual([
      { name: 'A', fields: [{ name: 'password', value: 'A-value' }] },
      { name: 'D', fields: [{ name: 'password', value: 'D-value' }] },
    ])
  })

  test('the result line names the renamed items only when there are some', () => {
    expect(importResultText({ imported: 1, renamed: 0 })).toBe('Imported 1 item.')
    expect(importResultText({ imported: 5, renamed: 2 })).toBe('Imported 5 items. 2 names were taken, so they got a number.')
  })
})

describe('the words of the page', () => {
  test('the key protection line says where the values are; a file says that the host has no keyring', () => {
    expect(protectionText('keychain')).toBe('Values are kept in the macOS keychain.')
    expect(protectionText('file')).toContain('This host has no system keyring.')
  })

  test('1Password not connected is an option, and an unreachable account gives its reason', () => {
    expect(onePasswordStateText({ status: 'not-connected' })).toStartWith('Not connected.')
    expect(onePasswordStateText({ status: 'connected', mode: 'service-account', account: 'acme' })).toBe('Connected with a service account · acme.')
    expect(onePasswordStateText({ status: 'unreachable', mode: 'desktop', account: null, reason: '1Password is locked.' })).toBe('Cannot reach 1Password: 1Password is locked.')
  })

  test('an app that binds two fields of an item is named once', () => {
    expect(usedByText(savedItem())).toBeNull()
    expect(usedByText(savedItem({ usedBy: [
      { appId: 'a', appName: 'Deployer', secret: 'USER', field: 'username' },
      { appId: 'a', appName: 'Deployer', secret: 'PASS', field: 'password' },
      { appId: 'b', appName: 'Notifier', secret: 'TOKEN', field: 'password' },
    ] }))).toBe('Used by Deployer, Notifier')
  })

  test('the 1Password picker finds an item by its title, vault, or website', () => {
    const summary = (title: string, vaultName: string, website: string | null): OnePasswordItemSummary => ({
      vaultId: vaultName, vaultName, itemId: title, title, category: 'Login', website, updatedAt: 1, linkedItemId: null,
    })
    const all = [summary('Stripe', 'Work', 'stripe.com'), summary('GitHub', 'Personal', 'github.com')]
    expect(filterOnePasswordItems(all, '').map((item) => item.title)).toEqual(['Stripe', 'GitHub'])
    expect(filterOnePasswordItems(all, 'personal').map((item) => item.title)).toEqual(['GitHub'])
    expect(filterOnePasswordItems(all, 'stripe.com work').map((item) => item.title)).toEqual(['Stripe'])
  })
})
