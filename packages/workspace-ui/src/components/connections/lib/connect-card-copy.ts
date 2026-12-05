import { CONNECTION_LABELS } from '@solus/contracts/connections'
import type { ConnectionProvider, ConnectionReason } from '@solus/contracts/connections'
import type { ConnectRequest } from '../../../contexts/connections/connect-request.store.svelte'


export interface ConnectCardCopy {
  name: string
  providerLabel: string
  purpose: string
}

const PURPOSE = {
  'pull-requests': 'Needed to read and write pull requests on your behalf.',
  issues: 'Needed to read and write issues on your behalf.',
  jira: 'Needed to read and update Jira issues.',
  unspecified: 'Needed to continue.',
} satisfies Record<ConnectionReason, string>

const PRODUCT_NAME = {
  'pull-requests': null,
  issues: null,
  jira: 'Jira',
  unspecified: null,
} satisfies Record<ConnectionReason, string | null>

export function connectCardCopy(
  provider: ConnectionProvider,
  reason: ConnectionReason,
): ConnectCardCopy {
  const label = CONNECTION_LABELS[provider]
  return {
    name: PRODUCT_NAME[reason] ?? label,
    providerLabel: label,
    purpose: PURPOSE[reason],
  }
}

export function integrationConnectCardCopy(integrationName: string): ConnectCardCopy {
  return {
    name: integrationName,
    providerLabel: integrationName,
    purpose: 'Needed to use its tools.',
  }
}

export function connectRequestCopy(request: ConnectRequest): ConnectCardCopy {
  if (request.kind === 'custom-server') {
    const name = request.name ?? 'MCP server'
    return { name, providerLabel: name, purpose: 'Add it, then sign in to use its tools.' }
  }
  return request.kind === 'integration' ? integrationConnectCardCopy(request.integrationName) : connectCardCopy(request.provider, request.reason)
}

export interface CustomServerStep {
  title: string
  hint?: string
  state: 'done' | 'current' | 'next'
}

export function customServerSteps(addedUrl: string | undefined): CustomServerStep[] {
  return [
    { title: 'Add the server', hint: addedUrl ?? 'A URL, a command, or the JSON from a server’s setup page.', state: addedUrl ? 'done' : 'current' },
    { title: 'Sign in', hint: 'Give Solus access to its tools.', state: addedUrl ? 'current' : 'next' },
  ]
}

export function connectCardHeading(total: number, settled: number, needsOnlyAddress = false): string {
  if (needsOnlyAddress) return 'Server address needed'
  if (settled === total) return total === 1 ? 'Connected' : 'All connected'
  return total === 1 ? 'Sign-in needed' : `${total} sign-ins needed`
}

export function connectContinuePrompt(labels: string[]): string {
  return `${new Intl.ListFormat('en', { type: 'conjunction' }).format(labels)} connected — continue`
}
