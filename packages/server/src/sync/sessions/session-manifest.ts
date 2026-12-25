import { reasoningEffortSchema } from '@solus/contracts/reasoning-effort'
import { z } from 'zod'
import { sessionStarterSchema } from '@solus/contracts/session-starter'
import { gitNameSchema } from '../../git/git-name'


const turnSnapshotSchema = z.object({
  index: z.number(),
  fromTreeSha: gitNameSchema,
  toTreeSha: gitNameSchema,
  sha: gitNameSchema,
  timestamp: z.number(),
  partial: z.boolean(),
  userMessagePreview: z.string(),
  traceId: z.string().optional(),
  filesChanged: z.number(),
  additions: z.number(),
  deletions: z.number(),
})

const threadFileSchema = z.object({
  key: z.string(),
  relativePath: z.string(),
  length: z.number(),
  parts: z.array(z.string().regex(/^\d+\.\d+$/)),
  whole: z.boolean().optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
})

const threadSchema = z.object({
  threadId: z.string(),
  provider: z.string(),
  startedAs: z.enum(['start', 'fork', 'handoff']).optional(),
  files: z.array(threadFileSchema),
})

const codeBundleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stored'), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number(), refs: z.record(z.string(), z.string()) }),
  z.object({ kind: z.literal('empty') }),
  z.object({ kind: z.literal('too-large'), bytes: z.number() }),
  z.object({ kind: z.literal('failed') }),
])

const repositorySchema = z.object({
  name: z.string().min(1),
  working: z.boolean(),
  repositoryKey: z.string().nullable(),
  remoteUrl: z.string().nullable(),
  baseSha: gitNameSchema,
  ownsWorktree: z.boolean(),
  sessionPaths: z.object({ turnPaths: z.array(z.string()), sessionChangedFiles: z.array(z.string()) }),
})

const unchangedMemberSchema = z.object({
  name: z.string().min(1),
  repositoryKey: z.string().nullable(),
  remoteUrl: z.string().nullable(),
  branch: gitNameSchema.nullable(),
  headSha: gitNameSchema.nullable(),
})

const repositoryCodeSchema = z.object({
  repository: z.string(),
  head: z.object({ sha: gitNameSchema.nullable(), branch: gitNameSchema.nullable() }),
  snapshots: z.array(turnSnapshotSchema),
  bundle: codeBundleSchema.nullable(),
})

const turnSchema = z.object({
  operationId: z.string(),
  endedAt: z.number(),
  provider: z.string(),
  threadId: z.string(),
  partial: z.boolean(),
  code: z.array(repositoryCodeSchema),
})

const checkpointCodeSchema = z.object({
  repository: z.string(),
  head: z.object({ sha: gitNameSchema.nullable(), branch: gitNameSchema.nullable() }),
  treeSha: gitNameSchema,
  indexTreeSha: gitNameSchema.optional(),
  commit: gitNameSchema,
  bundle: codeBundleSchema.nullable(),
})

const checkpointFolderSchema = z.object({
  tree: z.string(),
  bundle: codeBundleSchema,
})

export const THREAD_PIECE_BYTES = 31 * 1024 * 1024
export const SESSION_MANIFEST_VERSION = 3

export const sessionManifestSchema = z.object({
  schemaVersion: z.literal(SESSION_MANIFEST_VERSION),
  session: z.object({
    id: z.string(), organizationId: z.string(),
    title: z.string().nullable().optional(), model: z.string().nullable().optional(),
    reasoningEffort: reasoningEffortSchema.nullable().optional(),
    permissionMode: z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']).nullable().optional(),
    startedBy: sessionStarterSchema.nullable().optional(), parentSessionId: z.string().nullable().optional(),
    rootSessionId: z.string().nullable().optional(),
  }),
  threads: z.array(threadSchema),
  lineage: z.array(z.object({ threadId: z.string(), provider: z.string(), startedAs: z.enum(['start', 'fork', 'handoff']) })),
  lastProjectRoot: z.string().nullable(),
  repositories: z.array(repositorySchema),
  unchangedMembers: z.array(unchangedMemberSchema),
  turns: z.array(turnSchema),
  checkpoint: z.object({ at: z.number(), code: z.array(checkpointCodeSchema), folder: checkpointFolderSchema.optional() }).nullable(),
})

export type SessionManifest = z.infer<typeof sessionManifestSchema>
export type SessionManifestTurn = z.infer<typeof turnSchema>
export type SessionManifestThreadFile = z.infer<typeof threadFileSchema>
export type SessionManifestCodeBundle = z.infer<typeof codeBundleSchema>
export type SessionManifestRepository = z.infer<typeof repositorySchema>
export type SessionManifestUnchangedMember = z.infer<typeof unchangedMemberSchema>
export type SessionManifestRepositoryCode = z.infer<typeof repositoryCodeSchema>
export type SessionManifestCheckpointCode = z.infer<typeof checkpointCodeSchema>
export type SessionManifestCheckpointFolder = z.infer<typeof checkpointFolderSchema>

export function emptySessionManifest(sessionId: string, organizationId: string): SessionManifest {
  return { schemaVersion: SESSION_MANIFEST_VERSION, session: { id: sessionId, organizationId }, threads: [], lineage: [], lastProjectRoot: null, repositories: [], unchangedMembers: [], turns: [], checkpoint: null }
}

export function storedCodeBundles(manifest: SessionManifest | null): Array<{ sha256: string; bytes: number }> {
  if (!manifest) return []
  const bundles = new Map<string, { sha256: string; bytes: number }>()
  const captures = [...manifest.turns.flatMap((turn) => turn.code), ...manifest.checkpoint?.code ?? [], ...manifest.checkpoint?.folder ? [manifest.checkpoint.folder] : []]
  for (const { bundle } of captures) if (bundle?.kind === 'stored') bundles.set(bundle.sha256, { sha256: bundle.sha256, bytes: bundle.bytes })
  return [...bundles.values()]
}

export function workingRepositoryOf(manifest: SessionManifest): SessionManifestRepository | null {
  return manifest.repositories.find((repository) => repository.working) ?? null
}

export function lastHeadOf(manifest: SessionManifest, repository: string): { sha: string | null; branch: string | null } | null {
  const checkpoint = checkpointIsNewer(manifest) ? manifest.checkpoint?.code.find((code) => code.repository === repository) : undefined
  if (checkpoint) return checkpoint.head
  for (const turn of [...manifest.turns].reverse()) {
    const code = turn.code.find((entry) => entry.repository === repository)
    if (code) return code.head
  }
  return null
}

export function checkpointIsNewer(manifest: SessionManifest): boolean {
  return !!manifest.checkpoint && manifest.checkpoint.at > (manifest.turns.at(-1)?.endedAt ?? 0)
}
