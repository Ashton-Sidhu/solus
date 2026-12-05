import type { IntegrationConnection } from '../integration-types'


export interface CommandValuesText {
  text: string
  detail: string | null
  action: 'Enter values' | 'Change values'
  hasValues: boolean
}

export function commandValuesText(names: readonly string[], connection: Pick<IntegrationConnection, 'status'> | null | undefined): CommandValuesText {
  const hasValues = connection?.status === 'connected'
  const count = names.length === 1 ? '1 value' : `${names.length} values`
  return hasValues
    ? { text: `${count} saved on this host`, detail: null, action: 'Change values', hasValues }
    : { text: 'No values yet', detail: `Needs ${names.join(', ')}.`, action: 'Enter values', hasValues }
}
