import type { IntegrationAuthChoice, IntegrationEnvValue } from '@solus/contracts/integration-types'
import { checkAuthChoice, type AuthChoiceField, type AuthChoiceKind, type HeaderDraft } from '@solus/contracts/integrations/auth-choice'
import { customUrlProblem, urlHost } from './integration-labels'

export interface AddressFormProblem {
  field: 'address' | AuthChoiceField
  reason: string
}

export interface AddressFormCheck {
  url: string
  name: string
  auth: IntegrationAuthChoice
  values: IntegrationEnvValue[]
}

export class McpAddressForm {
  address = $state('')
  name = $state('')
  authKind = $state<AuthChoiceKind>('automatic')
  clientId = $state('')
  clientSecret = $state('')
  scopes = $state('')
  headers = $state<HeaderDraft[]>([{ name: '', value: '' }])
  problem = $state<AddressFormProblem | null>(null)

  get suggestedName(): string {
    const url = this.address.trim()
    return url ? urlHost(url) : 'Linear'
  }

  problemOf(field: AddressFormProblem['field']): string | null {
    return this.problem?.field === field ? this.problem.reason : null
  }

  addHeader(): void {
    this.headers.push({ name: '', value: '' })
  }

  removeHeader(index: number): void {
    this.headers.splice(index, 1)
    if (this.headers.length === 0) this.addHeader()
  }

  check(): AddressFormCheck | null {
    const url = this.address.trim()
    const urlProblem = customUrlProblem(url)
    if (urlProblem) {
      this.problem = { field: 'address', reason: urlProblem }
      return null
    }
    const choice = checkAuthChoice({ kind: this.authKind, clientId: this.clientId, clientSecret: this.clientSecret, scopes: this.scopes, headers: this.headers })
    if (!choice.ok) {
      this.problem = { field: choice.field, reason: choice.reason }
      return null
    }
    this.problem = null
    return { url, name: this.name.trim() || urlHost(url), auth: choice.auth, values: choice.values }
  }

  takeSecrets(): void {
    this.clientSecret = ''
    for (const header of this.headers) header.value = ''
  }
}
