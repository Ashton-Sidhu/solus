import { routeAnswerText, type HostConnectionCheck } from './host-connection-check'
import { lastSeenText, type HostReadinessState } from './host-readiness'

export interface DialError {
  message: string
  code: string | null
  at: number
}

export interface HostDiagnostics {
  hostId: string
  label: string
  installationId: string | null
  state: HostReadinessState
  dialedUrl: string | null
  routes: readonly { kind: string; url: string }[]
  attempt: number
  lastDialError: DialError | null
  hostVersion: string | null
  clientVersion: string
  connectionCheck: HostConnectionCheck | null
  isCheckingConnection: boolean
}

export interface HostDiagnosticRow {
  label: string
  value: string
  isCode?: boolean
}

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function hostDiagnosticRows(diagnostics: HostDiagnostics, now = Date.now()): HostDiagnosticRow[] {
  const { state } = diagnostics
  const rows: HostDiagnosticRow[] = [
    {
      label: 'Last seen',
      value: state.lastSeenAt === null
        ? 'Not connected from this device yet'
        : `${lastSeenText(state.lastSeenAt, now)} (${clockTime(state.lastSeenAt)})`,
    },
    { label: 'Address', value: diagnostics.dialedUrl || 'No address', isCode: !!diagnostics.dialedUrl },
  ]
  const otherRoutes = diagnostics.routes.filter((route) => route.url !== diagnostics.dialedUrl)
  if (otherRoutes.length > 0) {
    rows.push({ label: 'Other addresses', value: otherRoutes.map((route) => `${route.url} (${route.kind})`).join(', '), isCode: true })
  }
  rows.push({ label: 'Failed dials', value: String(diagnostics.attempt) })
  if (diagnostics.lastDialError) {
    const { message, code, at } = diagnostics.lastDialError
    rows.push({ label: 'Last error', value: `${code ? `${code}: ` : ''}${message} (${clockTime(at)})` })
  }
  for (const route of diagnostics.connectionCheck?.routes ?? []) {
    rows.push({ label: 'Address check', value: `${route.url} (${route.kind}): ${routeAnswerText(route.answer)}` })
  }
  rows.push(
    { label: 'Host version', value: diagnostics.hostVersion ?? 'Unknown' },
    { label: 'This device', value: `Solus ${diagnostics.clientVersion}` },
    { label: 'Host ID', value: diagnostics.hostId, isCode: true },
  )
  if (diagnostics.installationId) rows.push({ label: 'Installation ID', value: diagnostics.installationId, isCode: true })
  return rows
}
