import { z } from 'zod'
import { apiDatetimeSchema } from './api-fields'
import { sharedProjectSchema } from './shared-projects'

export const KEPT_FOLDER_HOST = 'solus.sh'
export const KEPT_FOLDER_REMOTE = 'solus'
export const KEPT_FOLDER_BRANCH = 'main'
export const KEPT_FOLDER_GRACE_DAYS = 30

export const keptFolderIdSchema = z.string().regex(/^[a-f0-9]{24}$/)

export interface KeptFolderAddress {
  organizationId: string
  keptFolderId: string
}

export function keptFolderRemoteUrl(address: KeptFolderAddress): string {
  return `https://${KEPT_FOLDER_HOST}/${encodeURIComponent(address.organizationId)}/${address.keptFolderId}.git`
}

export function keptFolderRepositoryKey(address: KeptFolderAddress): string {
  return `${KEPT_FOLDER_HOST}/${address.organizationId}/${address.keptFolderId}`.toLowerCase()
}

export function isKeptFolderKey(repositoryKey: string): boolean {
  return repositoryKey.toLowerCase().startsWith(`${KEPT_FOLDER_HOST}/`)
}

export function keptFolderIdOf(repositoryKey: string): string | null {
  if (!isKeptFolderKey(repositoryKey)) return null
  const id = repositoryKey.split('/').at(-1) ?? ''
  return keptFolderIdSchema.safeParse(id).success ? id : null
}

export function keptFolderAddressOfRemote(remoteUrl: string): KeptFolderAddress | null {
  let url: URL
  try { url = new URL(remoteUrl.trim()) } catch { return null }
  if (url.protocol !== 'https:' || url.hostname !== KEPT_FOLDER_HOST) return null
  const [organization, file, ...rest] = url.pathname.split('/').filter(Boolean)
  const keptFolderId = file?.replace(/\.git$/, '')
  if (!organization || !keptFolderId || rest.length > 0 || !keptFolderIdSchema.safeParse(keptFolderId).success) return null
  return { organizationId: decodeURIComponent(organization), keptFolderId }
}

export const keptFolderCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
}).strict()
export type KeptFolderCreateRequest = z.infer<typeof keptFolderCreateRequestSchema>

export const keptFolderSchema = z.object({
  id: keptFolderIdSchema,
  organizationId: z.string().min(1).max(128),
  projectId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  repositoryKey: z.string().min(1).max(512),
  project: sharedProjectSchema,
}).strict()
export type KeptFolder = z.infer<typeof keptFolderSchema>

export const keptFolderAccessRequestSchema = z.object({
  access: z.enum(['read', 'write']),
}).strict()
export type KeptFolderAccessRequest = z.infer<typeof keptFolderAccessRequestSchema>

export const keptFolderAccessSchema = z.object({
  remote: z.url().max(2048),
  token: z.string().max(4096),
  expiresAt: apiDatetimeSchema,
}).strict()
export type KeptFolderAccess = z.infer<typeof keptFolderAccessSchema>

export const projectPublishFolderRequestSchema = z.object({
  owner: z.string().trim().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/),
  private: z.boolean(),
}).strict()
export type ProjectPublishFolderRequest = z.infer<typeof projectPublishFolderRequestSchema>

export const KEPT_FOLDER_IGNORE = [
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.keystore',
  '*.jks',
  'id_rsa*',
  'id_ed25519*',
  'id_ecdsa*',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.aws/',
  '.ssh/',
  '.gnupg/',
  'credentials.json',
  'service-account*.json',
  '*.tfstate',
  '*.tfstate.*',
  '.terraform/',
  'node_modules/',
  'bower_components/',
  'jspm_packages/',
  '.pnpm-store/',
  '.yarn/cache/',
  '.yarn/install-state.gz',
  'vendor/bundle/',
  '.venv/',
  'venv/',
  'env/',
  '__pycache__/',
  '*.py[cod]',
  '.pytest_cache/',
  '.mypy_cache/',
  '.ruff_cache/',
  '.tox/',
  '.ipynb_checkpoints/',
  '*.egg-info/',
  'dist/',
  'build/',
  'out/',
  'target/',
  '.next/',
  '.nuxt/',
  '.svelte-kit/',
  '.astro/',
  '.turbo/',
  '.parcel-cache/',
  '.cache/',
  '.vercel/',
  '.netlify/',
  '.wrangler/',
  '.expo/',
  '.gradle/',
  'DerivedData/',
  'Pods/',
  '.dart_tool/',
  'coverage/',
  '.nyc_output/',
  '*.log',
  'logs/',
  'tmp/',
  'temp/',
  '*.tmp',
  '*.swp',
  '*.swo',
  '*~',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '.idea/',
  '*.sqlite-wal',
  '*.sqlite-shm',
  '*.db-wal',
  '*.db-shm',
  '*.iso',
  '*.dmg',
  '*.vmdk',
  '*.qcow2',
] as const
