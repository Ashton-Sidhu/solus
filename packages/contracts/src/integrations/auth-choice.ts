import { integrationHeaderNamesSchema, oauthScopesSchema, type IntegrationAuthChoice, type IntegrationEnvValue } from '../integration-types'


export type AuthChoiceKind = IntegrationAuthChoice['kind']

export const AUTH_CHOICES: readonly { kind: AuthChoiceKind; label: string; description: string }[] = [
  { kind: 'automatic', label: 'Automatic', description: 'Solus checks the server and uses the sign-in it offers.' },
  { kind: 'oauth', label: 'OAuth', description: 'Each person signs in on the server’s sign-in page.' },
  { kind: 'bearer', label: 'API key', description: 'Each person pastes a key. Solus sends it as a bearer token.' },
  { kind: 'headers', label: 'Headers', description: 'Each person gives a value for each header you name, such as X-API-Key.' },
  { kind: 'none', label: 'None', description: 'The server needs no sign-in.' },
]

export interface HeaderDraft {
  name: string
  value: string
}

export interface AuthChoiceDraft {
  kind: AuthChoiceKind
  clientId: string
  clientSecret: string
  scopes: string
  headers: readonly HeaderDraft[]
}

export type AuthChoiceField = 'clientId' | 'scopes' | 'headers'

export type AuthChoiceCheck =
  | { ok: true; auth: IntegrationAuthChoice; values: IntegrationEnvValue[] }
  | { ok: false; field: AuthChoiceField; reason: string }

export function requestAuthOf(auth: IntegrationAuthChoice): IntegrationAuthChoice | undefined {
  return auth.kind === 'automatic' && !auth.scopes && !auth.client ? undefined : auth
}

export function takesOAuthFields(kind: AuthChoiceKind): boolean {
  return kind === 'automatic' || kind === 'oauth'
}

export function parseScopes(text: string): { ok: true; scopes: string[] | null } | { ok: false; reason: string } {
  const words = text.split(/[\s,]+/).filter((word) => word.length > 0)
  if (words.length === 0) return { ok: true, scopes: null }
  const parsed = oauthScopesSchema.safeParse([...new Set(words)])
  return parsed.success ? { ok: true, scopes: parsed.data } : { ok: false, reason: parsed.error.issues[0]?.message ?? 'A scope is not valid.' }
}

export function parseHeaderNames(text: string): { ok: true; names: string[] } | { ok: false; reason: string } {
  const words = text.split(/[\s,]+/).filter((word) => word.length > 0)
  if (words.length === 0) return { ok: false, reason: 'Name at least one header.' }
  const parsed = integrationHeaderNamesSchema.safeParse(words)
  return parsed.success ? { ok: true, names: parsed.data } : { ok: false, reason: parsed.error.issues[0]?.message ?? 'A header name is not valid.' }
}

export function checkAuthChoice(draft: AuthChoiceDraft): AuthChoiceCheck {
  switch (draft.kind) {
    case 'bearer':
    case 'none':
      return { ok: true, auth: { kind: draft.kind }, values: [] }
    case 'headers':
      return checkHeaders(draft.headers)
    case 'automatic':
    case 'oauth':
      return checkOAuth(draft.kind, draft)
  }
}

function checkOAuth(kind: 'automatic' | 'oauth', draft: AuthChoiceDraft): AuthChoiceCheck {
  const clientId = draft.clientId.trim()
  if (!clientId && draft.clientSecret) return { ok: false, field: 'clientId', reason: 'Enter the client ID that goes with the secret.' }
  const scopes = parseScopes(draft.scopes)
  if (!scopes.ok) return { ok: false, field: 'scopes', reason: scopes.reason }
  const auth: Extract<IntegrationAuthChoice, { kind: 'automatic' | 'oauth' }> = { kind }
  if (scopes.scopes) auth.scopes = scopes.scopes
  if (clientId) auth.client = draft.clientSecret ? { clientId, clientSecret: draft.clientSecret } : { clientId }
  return { ok: true, auth, values: [] }
}

function checkHeaders(headers: readonly HeaderDraft[]): AuthChoiceCheck {
  const rows = headers.map((header) => ({ name: header.name.trim(), value: header.value })).filter((header) => header.name || header.value)
  if (rows.some((header) => !header.name)) return { ok: false, field: 'headers', reason: 'Give each value a header name.' }
  const names = integrationHeaderNamesSchema.safeParse(rows.map((header) => header.name))
  if (!names.success) return { ok: false, field: 'headers', reason: rows.length === 0 ? 'Name at least one header.' : names.error.issues[0]?.message ?? 'A header name is not valid.' }
  const values = rows.filter((header) => header.value.length > 0)
  return { ok: true, auth: { kind: 'headers', names: names.data }, values }
}
