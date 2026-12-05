import { z } from 'zod'









export const WORKTREE_BRANCH_NAMING_MODES = ['generated', 'static', 'custom'] as const
export type WorktreeBranchNamingMode = (typeof WORKTREE_BRANCH_NAMING_MODES)[number]

export interface WorktreeBranchNaming {
  mode: WorktreeBranchNamingMode
  prefix: string
  template: string
}

export const WORKTREE_BRANCH_TOKENS = ['prefix', 'slug', 'id', 'user'] as const
type WorktreeBranchToken = (typeof WORKTREE_BRANCH_TOKENS)[number]

export const DEFAULT_WORKTREE_BRANCH_NAMING: WorktreeBranchNaming = {
  mode: 'generated',
  prefix: 'solus',
  template: '{prefix}/{slug}',
}

export const worktreeBranchNamingSchema = z.object({
  mode: z.enum(WORKTREE_BRANCH_NAMING_MODES),
  prefix: z.string().max(100),
  template: z.string().max(200),
}).strict()

export interface WorktreeBranchNamer {
  naming: WorktreeBranchNaming
  user: string | null
}

export interface WorktreeBranchValues {
  id: string
  slug: string | null
}

const TOKEN_PATTERN = /\{([^{}]*)\}/g
const SHORT_ID_PATTERN = '[0-9a-f]{8}'
const ID_SENTINEL = 'qidsentinelq'

function isToken(name: string): name is WorktreeBranchToken {
  return WORKTREE_BRANCH_TOKENS.some((token) => token === name)
}

export function worktreeBranchTemplate(naming: WorktreeBranchNaming): string {
  if (naming.mode === 'static') return '{prefix}/{id}'
  if (naming.mode === 'custom') return naming.template.trim()
  return '{prefix}/{slug}'
}

export function namesFromTitle(naming: WorktreeBranchNaming): boolean {
  return worktreeBranchTemplate(effectiveWorktreeBranchNaming(naming)).includes('{slug}')
}

export function slugifyBranchTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40)
    .replace(/-+$/, '')
}

export function isValidBranchName(name: string): boolean {
  if (!name || name === '@' || name === 'HEAD' || name.length > 200) return false
  if (name.startsWith('-') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) return false
  if (name.includes('..') || name.includes('//') || name.includes('@{')) return false
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) return false
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'))
}

export function cleanBranchName(raw: string): string {
  return raw
    .trim()
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x20\x7f~^:?*[\\]+/g, '-')
    .replace(/@\{/g, '-')
    .replace(/\.{2,}/g, '.')
    .split('/')
    .map((part) => part.replace(/^[.-]+/, '').replace(/(\.lock)+$/, '').replace(/-{2,}/g, '-').replace(/[.-]+$/, ''))
    .filter(Boolean)
    .join('/')
}

export function worktreeBranchNamingError(naming: WorktreeBranchNaming): string | null {
  const template = worktreeBranchTemplate(naming)
  if (!template) return 'Enter a template.'
  for (const [, token] of template.matchAll(TOKEN_PATTERN)) {
    if (!isToken(token)) return `Unknown token {${token}}. Use {prefix}, {slug}, {id}, or {user}.`
  }
  if (!render(naming, { id: '0a1b2c3d', slug: 'example-title' }, 'user')) {
    return 'The template does not make a valid git branch name.'
  }
  return null
}

export function effectiveWorktreeBranchNaming(naming: WorktreeBranchNaming | null | undefined): WorktreeBranchNaming {
  return naming && !worktreeBranchNamingError(naming) ? naming : DEFAULT_WORKTREE_BRANCH_NAMING
}

function render(naming: WorktreeBranchNaming, values: WorktreeBranchValues, user: string | null): string | null {
  const tokens = {
    prefix: cleanBranchName(naming.prefix),
    slug: values.slug ?? values.id,
    id: values.id,
    user: user ?? '',
  } satisfies Record<WorktreeBranchToken, string>
  let unknownToken = false
  const raw = worktreeBranchTemplate(naming).replace(TOKEN_PATTERN, (_, token: string) => {
    if (isToken(token)) return tokens[token]
    unknownToken = true
    return ''
  })
  if (unknownToken) return null
  const name = cleanBranchName(raw)
  return isValidBranchName(name) ? name : null
}

export function initialWorktreeBranchName(namer: WorktreeBranchNamer, id: string): string {
  const values = { id, slug: null }
  return render(effectiveWorktreeBranchNaming(namer.naming), values, namer.user)
    ?? render(DEFAULT_WORKTREE_BRANCH_NAMING, values, null)!
}

export function generatedWorktreeBranchName(title: string, namer: WorktreeBranchNamer, id: string): string | null {
  const naming = effectiveWorktreeBranchNaming(namer.naming)
  if (!namesFromTitle(naming)) return null
  const slug = slugifyBranchTitle(title)
  if (!slug) return null
  return render(naming, { id, slug }, namer.user)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function temporaryWorktreeBranchId(branch: string, namer: WorktreeBranchNamer): string | null {
  const naming = effectiveWorktreeBranchNaming(namer.naming)
  if (!namesFromTitle(naming)) return null
  const sample = render(naming, { id: ID_SENTINEL, slug: null }, namer.user)
  if (!sample) return null
  for (const form of new Set([sample, sample.replace(/\//g, '-')])) {
    const [first, ...rest] = escapeRegExp(form).split(ID_SENTINEL)
    const pattern = first + rest.map((part, index) => (index === 0 ? `(${SHORT_ID_PATTERN})` : '\\1') + part).join('')
    const id = new RegExp(`^${pattern}(?:-\\d+)?$`).exec(branch)?.[1]
    if (id) return id
  }
  return null
}

export function worktreeBranchPreview(naming: WorktreeBranchNaming, user: string | null = 'you'): string {
  const effective = effectiveWorktreeBranchNaming(naming)
  return render(effective, { id: '0a1b2c3d', slug: 'fix-login-redirect' }, user)
    ?? initialWorktreeBranchName({ naming: effective, user }, '0a1b2c3d')
}
