import {
  VAULT_FIELD_NAME_MAX,
  VAULT_ITEM_FIELDS_MAX,
  VAULT_ITEM_NAME_MAX,
  VAULT_VALUE_MAX,
  type VaultItem,
  type VaultItemSaveRequest,
} from '@solus/contracts/vault-items'

/**
 * The add and edit form of a vault item (docs/plans/password-vault.md §10). On
 * an edit the values are empty: the client never has them. Empty values keep the
 * saved ones; entered values replace every field of the item.
 */

export interface VaultFieldDraft {
  /** Identity of the row in the form only. */
  key: number
  name: string
  value: string
}

export interface VaultItemDraft {
  name: string
  fields: VaultFieldDraft[]
}

let nextFieldKey = 1

export function fieldDraft(name = '', value = ''): VaultFieldDraft {
  return { key: nextFieldKey++, name, value }
}

/** A new item starts with one password field; an edit starts with the item's field names and no values. */
export function itemDraft(item: VaultItem | null): VaultItemDraft {
  if (!item) return { name: '', fields: [fieldDraft('password')] }
  return { name: item.name, fields: item.fieldNames.map((name) => fieldDraft(name)) }
}

export function canAddField(draft: VaultItemDraft): boolean {
  return draft.fields.length < VAULT_ITEM_FIELDS_MAX
}

export type ItemSaveResult = { request: VaultItemSaveRequest } | { error: string }

/** The request that the form sends, or the reason it cannot send one. */
export function itemSaveRequest(draft: VaultItemDraft, item: VaultItem | null): ItemSaveResult {
  const name = draft.name.trim()
  if (!name) return { error: 'Enter a name.' }
  if (name.length > VAULT_ITEM_NAME_MAX) return { error: `A name has ${VAULT_ITEM_NAME_MAX} characters or fewer.` }
  // A linked item keeps its values in 1Password: only its name changes here.
  if (item?.kind === 'linked') return { request: { id: item.id, name } }

  const fields = draft.fields.map((field) => ({ name: field.name.trim(), value: field.value }))
  const hasValues = fields.some((field) => field.value !== '')
  if (item && !hasValues) {
    const unchanged = fields.length === item.fieldNames.length && fields.every((field, index) => field.name === item.fieldNames[index])
    if (!unchanged) return { error: 'To change the fields, enter a value for each field.' }
    return { request: { id: item.id, name } }
  }

  if (fields.length === 0) return { error: 'Add a field.' }
  if (fields.length > VAULT_ITEM_FIELDS_MAX) return { error: `An item has ${VAULT_ITEM_FIELDS_MAX} fields or fewer.` }
  if (fields.some((field) => !field.name)) return { error: 'Enter a name for each field.' }
  if (fields.some((field) => field.name.length > VAULT_FIELD_NAME_MAX)) return { error: `A field name has ${VAULT_FIELD_NAME_MAX} characters or fewer.` }
  if (new Set(fields.map((field) => field.name.toLowerCase())).size !== fields.length) return { error: 'Two fields have the same name.' }
  if (fields.some((field) => field.value === '')) {
    return { error: item ? 'Enter a value for each field, or leave all values empty to keep them.' : 'Enter a value for each field.' }
  }
  if (fields.some((field) => field.value.length > VAULT_VALUE_MAX)) return { error: `A value has ${VAULT_VALUE_MAX} characters or fewer.` }
  return { request: item ? { id: item.id, name, fields } : { name, fields } }
}
