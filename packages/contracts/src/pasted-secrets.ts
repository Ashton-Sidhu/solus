import { z } from 'zod'

interface KeyFormat {
  readonly name: string
  readonly pattern: RegExp
  readonly body: 'alnum' | 'letters' | null
}

const KEY_FORMATS: readonly KeyFormat[] = [
  { name: 'OPENROUTER_API_KEY', pattern: /^(sk-or-v1-)[0-9a-f]{64}$/, body: null },
  { name: 'ANTHROPIC_API_KEY', pattern: /^(sk-ant-(?:api03|admin01)-)([A-Za-z0-9_-]{93})AA$/, body: 'alnum' },
  { name: 'CLAUDE_CODE_OAUTH_TOKEN', pattern: /^(sk-ant-oat01-)[A-Za-z0-9_-]{80,120}$/, body: 'alnum' },
  {
    name: 'OPENAI_API_KEY',
    pattern: /^(sk-(?:proj|svcacct|admin)-)(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})T3BlbkFJ(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})$/,
    body: 'alnum',
  },
  { name: 'OPENAI_API_KEY', pattern: /^(sk-)[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/, body: 'alnum' },
  { name: 'GITHUB_TOKEN', pattern: /^(gh[pousr]_)[A-Za-z0-9]{36}$/, body: 'alnum' },
  { name: 'GITHUB_TOKEN', pattern: /^(github_pat_)[A-Za-z0-9]{22}_[A-Za-z0-9]{59}$/, body: 'alnum' },
  { name: 'GOOGLE_API_KEY', pattern: /^(AIza)[0-9A-Za-z_-]{35}$/, body: 'alnum' },
  { name: 'GROQ_API_KEY', pattern: /^(gsk_)[A-Za-z0-9]{52}$/, body: 'alnum' },
  { name: 'XAI_API_KEY', pattern: /^(xai-)[A-Za-z0-9]{80}$/, body: 'alnum' },
  { name: 'HF_TOKEN', pattern: /^(hf_)[A-Za-z]{34}$/, body: 'letters' },
  { name: 'PERPLEXITY_API_KEY', pattern: /^(pplx-)[A-Za-z0-9]{48}$/, body: 'alnum' },
  { name: 'REPLICATE_API_TOKEN', pattern: /^(r8_)[A-Za-z0-9]{37}$/, body: 'alnum' },
  { name: 'STRIPE_SECRET_KEY', pattern: /^((?:sk|rk)_(?:live|test)_)[A-Za-z0-9]{24,247}$/, body: 'alnum' },
  { name: 'NPM_TOKEN', pattern: /^(npm_)[A-Za-z0-9]{36}$/, body: 'alnum' },
  { name: 'LINEAR_API_KEY', pattern: /^(lin_api_)[A-Za-z0-9]{40}$/, body: 'alnum' },
  { name: 'SENDGRID_API_KEY', pattern: /^(SG\.)[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/, body: 'alnum' },
  { name: 'SLACK_TOKEN', pattern: /^(xox[bp]-)\d{6,}-\d{6,}(?:-\d{6,})?-[A-Za-z0-9]{24,64}$/, body: null },
]

const PUBLIC_ENV_PREFIXES = ['NEXT_PUBLIC_', 'NUXT_PUBLIC_', 'EXPO_PUBLIC_', 'PUBLIC_', 'VITE_', 'REACT_APP_', 'VUE_APP_', 'GATSBY_', 'STORYBOOK_']

const PASTED_ASSIGNMENT = /^(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]{0,63})[ \t]*=[ \t]*(["']?)([^\s"'#]+)\2(?:[ \t]*#.*)?$/

export const PASTED_SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

export const pastedSecretValueSchema = z.string().max(4096).refine((value) => value.trim().length > 0, 'A pasted key cannot be blank.')

export interface PastedSecret {
  value: string
  name: string
}

export interface PastedSecretLine extends PastedSecret {
  text: string
}

function looksRandom(body: string, alphabet: 'alnum' | 'letters'): boolean {
  return /[a-z]/.test(body) && /[A-Z]{2}/.test(body) && (alphabet === 'letters' || /\d/.test(body))
}

function keyFormatName(value: string): string | null {
  for (const format of KEY_FORMATS) {
    const match = format.pattern.exec(value)
    if (match === null) continue
    const prefix = match[1] ?? ''
    const body = match[2] ?? value.slice(prefix.length)
    if (format.body !== null && !looksRandom(body, format.body)) return null
    return format.name
  }
  return null
}

export function detectPastedSecret(line: string): PastedSecret | null {
  const trimmed = line.trim()
  if (trimmed.length === 0 || trimmed.length > 512) return null
  const assignment = PASTED_ASSIGNMENT.exec(trimmed)
  const assigned = assignment?.[1]?.toUpperCase()
  if (assigned !== undefined && PUBLIC_ENV_PREFIXES.some((prefix) => assigned.startsWith(prefix))) return null
  const value = assignment?.[3] ?? trimmed
  const name = keyFormatName(value)
  if (name === null) return null
  return { value, name: assignment?.[1] ?? name }
}

export function detectPastedSecrets(text: string): { secrets: PastedSecretLine[]; text: string } | null {
  const secrets: PastedSecretLine[] = []
  const remaining = text.replace(/([^\r\n]*)(\r\n?|\n|$)/g, (whole, line: string) => {
    const secret = detectPastedSecret(line)
    if (!secret) return whole
    secrets.push({ ...secret, text: line })
    return ''
  })
  return secrets.length === 0 ? null : { secrets, text: remaining.trim() ? remaining : '' }
}

export function pastedSecretReference(name: string, file: string): string {
  return `${name} (saved in \`${file}\`; read it inside commands and never print it)`
}

export function duplicatePastedSecretNames(names: readonly string[]): Set<string> {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const name of names) {
    if (seen.has(name)) duplicates.add(name)
    seen.add(name)
  }
  return duplicates
}

export const ONE_PASSWORD_SECRET_REFERENCE = /^op:\/\/[^/?#]+\/[^/?#]+(?:\/[^/?#]+){1,2}(?:\?attribute=[A-Za-z_-]+)?$/

export const vaultSecretRequestSchema = z.union([
  z.object({ itemId: z.string().min(1).max(200), field: z.string().min(1).max(200).optional() }).strict(),
  z.object({
    reference: z.string().trim().max(1024).regex(ONE_PASSWORD_SECRET_REFERENCE, 'Enter a 1Password secret reference, for example op://Private/Stripe/credential.'),
  }).strict(),
])

export type VaultSecretRequest = z.infer<typeof vaultSecretRequestSchema>

export function pastedSecretNameFor(...parts: string[]): string {
  const name = parts.join('_').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!name) return 'SECRET'
  return (/^\d/.test(name) ? `SECRET_${name}` : name).slice(0, 64).replace(/_+$/, '')
}

export function onePasswordReferenceParts(reference: string): { item: string; field: string } | null {
  if (!ONE_PASSWORD_SECRET_REFERENCE.test(reference.trim())) return null
  const segments = reference.trim().slice('op://'.length).split('?')[0].split('/')
  return { item: segments[1], field: segments[segments.length - 1] }
}
