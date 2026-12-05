import { describe, expect, test } from 'bun:test'
import type { SecretField, SecretRequestPrompt } from '@solus/contracts/secret-request'
import { canSubmitSecrets, secretAnswer } from '@solus/contracts/secret-request'
import type { VaultItem } from '@solus/contracts/vault-items'
import { deploymentChangeQuestion, publishAgainRequest, secretUpdateText } from '@solus/client-core/app-deployment'
import { applySuggestedItems, defaultSaveName, saveNameProblem } from '@solus/client-core/secret-vault'
import { boundItemLabel, vaultSecretChoices } from '../../packages/workspace-ui/src/components/app/manage/lib/app-secrets'

/**
 * Where the vault shows on desktop and web outside Settings
 * (docs/plans/password-vault.md §6, §7, §8.2): the request_secret card, the
 * Secrets section of an app, and the deployment of an app.
 */

function item(name: string, fieldNames: string[], kind: VaultItem['kind'] = 'saved'): VaultItem {
  return { id: `id-${name}`, name, kind, fieldNames, alwaysAllowAgents: false, source: 'manual', reference: null, usedBy: [], createdAt: 0, updatedAt: 0 }
}

const prompt = (fields: Partial<SecretRequestPrompt> = {}): SecretRequestPrompt => ({ name: 'Stripe key', reason: 'To charge.', delivery: 'ref', vault: true, ...fields })

describe('the request_secret card', () => {
  test('the item the agent named is picked, but never over what the person typed or declined', () => {
    const items = [item('Stripe', ['credential'])]
    const fields: SecretField[] = [{ value: '', isDeclined: false }, { value: 'typed', isDeclined: false }, { value: '', isDeclined: true }]
    applySuggestedItems(fields, [prompt({ item: 'stripe' }), prompt({ item: 'Stripe' }), prompt({ item: 'Stripe' })], items)
    expect(fields.map((field) => field.item?.id ?? null)).toEqual(['id-Stripe', null, null])
    // An answer with an item carries its id, never a value.
    expect(secretAnswer(fields.slice(0, 1))).toEqual([{ itemId: 'id-Stripe' }])
  })

  test('a card that may not use the vault picks nothing', () => {
    const fields: SecretField[] = [{ value: '', isDeclined: false }]
    applySuggestedItems(fields, [prompt({ item: 'Stripe', vault: false })], [item('Stripe', ['credential'])])
    expect(fields[0].item).toBeUndefined()
  })

  test('"Save to vault" asks for a name that is free, because the host would skip a save with a taken name', () => {
    const items = [item('OpenAI', ['credential'])]
    expect(defaultSaveName(prompt({ item: 'OpenAI ' }))).toBe('OpenAI')
    expect(defaultSaveName(prompt())).toBe('Stripe key')
    expect(saveNameProblem(items, 'openai')).toContain('has an item with this name')
    expect(saveNameProblem(items, ' ')).toBe('Give the item a name.')
    expect(saveNameProblem(items, 'OpenAI work')).toBeNull()
    expect(canSubmitSecrets([{ value: 'x', isDeclined: false, saveAs: { name: '', alwaysAllowAgents: false } }])).toBe(false)
  })
})

describe('the Secrets section of an app', () => {
  test('each field of each item is a choice, named by its item alone when the item has one field', () => {
    const choices = vaultSecretChoices([item('Stripe', ['credential']), item('GitHub', ['username', 'password'], 'linked')])
    expect(choices.map((choice) => [choice.label, choice.item])).toEqual([
      ['Stripe', { id: 'id-Stripe', field: 'credential' }],
      ['GitHub › username', { id: 'id-GitHub', field: 'username' }],
      ['GitHub › password', { id: 'id-GitHub', field: 'password' }],
    ])
    expect(new Set(choices.map((choice) => choice.key)).size).toBe(3)
    expect(boundItemLabel({ id: 'id-GitHub', name: 'GitHub', kind: 'linked', field: 'password' })).toBe('GitHub › password (1Password)')
  })
})

describe('the deployment of an app', () => {
  const deployment = { platform: 'docker' as const, host: null, tailscaleAddress: false, access: 'link' as const, role: 'editor' as const, version: 2 }

  test('the switch is a publish that keeps the rest of the deployment', () => {
    expect(publishAgainRequest('app1', deployment, { kind: 'secret-updates', isOn: false })).toEqual({ appId: 'app1', platform: 'docker', tailscaleAddress: false, access: 'link', role: 'editor', updateOnSecretChange: false })
    // WHY: a publish sends the active version. The person must know when the switch also publishes a newer one.
    expect(deploymentChangeQuestion({ kind: 'secret-updates', isOn: false }, deployment, 2)).toBeNull()
    expect(deploymentChangeQuestion({ kind: 'secret-updates', isOn: false }, deployment, 3)?.detail).toContain('also publishes version 3')
  })

  test('a pending change asks for a publish, and a failed one says the copy kept its secrets', () => {
    expect(secretUpdateText(null)).toBeNull()
    expect(secretUpdateText({ status: 'pending' })).toEqual({ tone: 'warning', text: 'A secret changed. Publish again to send it to the copy.' })
    expect(secretUpdateText({ status: 'failed', reason: 'The secret token cannot be read: gone.' })?.text).toContain('The copy runs with the secrets it had.')
  })
})
