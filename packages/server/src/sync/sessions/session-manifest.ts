import { z } from 'zod'
import { sessionStarterSchema } from '@solus/contracts/session-starter'

/**
 * `manifest.json` of a session repository (docs/plans/portable-sessions.md §5.1,
 * docs/plans/continue-on-another-host.md decision 11). Each turn commit and each
 * checkpoint rewrites it. A host that syncs a session reads only this file to
 * learn which other files to read.
 *
 * The code state of a session is a set of repositories: the working repository
 * and each member of its codebase that the session uses. Each capture (a turn,
 * or a checkpoint) adds, for each repository, the snapshots it took and the code
 * bundle that carries them.
 */

const turnSnapshotSchema = z.object({
  index: z.number(),
  fromTreeSha: z.string(),
  toTreeSha: z.string(),
  sha: z.string(),
  timestamp: z.number(),
  partial: z.boolean(),
  userMessagePreview: z.string(),
  traceId: z.string().optional(),
  filesChanged: z.number(),
  additions: z.number(),
  deletions: z.number(),
})

/**
 * One provider file of a thread. Each part is a file `threads/<threadId>/<key>/<turn>.<piece>`,
 * and a reader joins the parts in order. Each piece has at most `THREAD_PIECE_BYTES`.
 * A provider appends to most files: a capture adds the bytes after `length`. A
 * `whole` file (a database) changes in place: each capture that changed it writes it all again.
 */
const threadFileSchema = z.object({
  key: z.string(),
  /** Where the file is under the provider's own folder for the thread. */
  relativePath: z.string(),
  length: z.number(),
  parts: z.array(z.string().regex(/^\d+\.\d+$/)),
  whole: z.boolean().optional(),
  /** `whole` only: the SHA-256 of the file that `parts` hold. */
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
})

const threadSchema = z.object({
  threadId: z.string(),
  provider: z.string(),
  startedAs: z.enum(['start', 'fork', 'handoff']).optional(),
  files: z.array(threadFileSchema),
})

const codeBundleSchema = z.discriminatedUnion('kind', [
  /**
   * The bundle with this SHA-256 holds these refs. It is not a file of `main`. On
   * a host it is under `refs/solus/code/<sha256>`; in Solus Cloud it is an object
   * in R2 (docs/plans/session-storage.md §3).
   */
  z.object({ kind: z.literal('stored'), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number(), refs: z.record(z.string(), z.string()) }),
  /** Origin and the earlier bundles hold every object of the capture. */
  z.object({ kind: z.literal('empty') }),
  z.object({ kind: z.literal('too-large'), bytes: z.number() }),
  /** Git could not write the bundle; the code state of this capture is not in the repository. */
  z.object({ kind: z.literal('failed') }),
])

/** One repository of the session. */
const repositorySchema = z.object({
  /** Unique in the manifest: what each capture names it by. The folder name of a member on a host that clones it. */
  name: z.string().min(1),
  /** The repository the session works in. Exactly one has it. */
  working: z.boolean(),
  repositoryKey: z.string().nullable(),
  /** The clone URL of `origin`; null for a repository with no remote, whose bundles carry its whole history. */
  remoteUrl: z.string().nullable(),
  baseSha: z.string(),
  /** False for a session that ran in a checkout that other authors also edit. */
  ownsWorktree: z.boolean(),
  sessionPaths: z.object({ turnPaths: z.array(z.string()), sessionChangedFiles: z.array(z.string()) }),
})

/**
 * A `git` member of the session's codebase that the session never changed: it has
 * no snapshot base, so no snapshots and no bundle. The target copies it from its
 * remote and checks out `headSha` (docs/plans/continue-on-another-host.md decision 11).
 */
const unchangedMemberSchema = z.object({
  name: z.string().min(1),
  repositoryKey: z.string().nullable(),
  /** The clone URL of `origin`, without credentials; null for a member with no remote, which stays on its host. */
  remoteUrl: z.string().nullable(),
  branch: z.string().nullable(),
  headSha: z.string().nullable(),
})

/** What one capture added in one repository. */
const repositoryCodeSchema = z.object({
  repository: z.string(),
  /** The branch and its tip at the capture. */
  head: z.object({ sha: z.string().nullable(), branch: z.string().nullable() }),
  /** The snapshots of the session that this capture covers. */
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

/** The live code state of one repository at a checkpoint: a commit of the whole worktree after the last snapshot. */
const checkpointCodeSchema = z.object({
  repository: z.string(),
  head: z.object({ sha: z.string().nullable(), branch: z.string().nullable() }),
  /** The tree of the worktree, untracked files included, ignored files left out. */
  treeSha: z.string(),
  /** A commit of `treeSha` whose parent is the last snapshot, or the base. */
  commit: z.string(),
  bundle: codeBundleSchema.nullable(),
})

/** The largest piece of a provider file in one Git file. Artifacts refuses a file above 32 MiB. */
export const THREAD_PIECE_BYTES = 31 * 1024 * 1024

export const sessionManifestSchema = z.object({
  schemaVersion: z.literal(3),
  session: z.object({
    id: z.string(), organizationId: z.string(),
    title: z.string().nullable().optional(), model: z.string().nullable().optional(),
    reasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode']).nullable().optional(),
    permissionMode: z.enum(['supervised', 'accept-edits', 'auto', 'full-access', 'plan']).nullable().optional(),
    startedBy: sessionStarterSchema.nullable().optional(), parentSessionId: z.string().nullable().optional(),
    rootSessionId: z.string().nullable().optional(),
  }),
  threads: z.array(threadSchema),
  lineage: z.array(z.object({ threadId: z.string(), provider: z.string(), startedAs: z.enum(['start', 'fork', 'handoff']) })),
  lastProjectRoot: z.string().nullable(),
  repositories: z.array(repositorySchema),
  /** The members of the session's codebase that no turn changed, as the last capture saw them. */
  unchangedMembers: z.array(unchangedMemberSchema),
  turns: z.array(turnSchema),
  /** The last checkpoint: the live code state after a turn. A restore uses it when it is newer than the last turn. */
  checkpoint: z.object({ at: z.number(), code: z.array(checkpointCodeSchema) }).nullable(),
})

export type SessionManifest = z.infer<typeof sessionManifestSchema>
export type SessionManifestTurn = z.infer<typeof turnSchema>
export type SessionManifestThreadFile = z.infer<typeof threadFileSchema>
export type SessionManifestCodeBundle = z.infer<typeof codeBundleSchema>
export type SessionManifestRepository = z.infer<typeof repositorySchema>
export type SessionManifestUnchangedMember = z.infer<typeof unchangedMemberSchema>
export type SessionManifestRepositoryCode = z.infer<typeof repositoryCodeSchema>
export type SessionManifestCheckpointCode = z.infer<typeof checkpointCodeSchema>

export function emptySessionManifest(sessionId: string, organizationId: string): SessionManifest {
  return { schemaVersion: 3, session: { id: sessionId, organizationId }, threads: [], lineage: [], lastProjectRoot: null, repositories: [], unchangedMembers: [], turns: [], checkpoint: null }
}

/** Each stored code bundle that `manifest` names: of each turn, and of its checkpoint. */
export function storedCodeBundles(manifest: SessionManifest | null): Array<{ sha256: string; bytes: number }> {
  if (!manifest) return []
  const bundles = new Map<string, { sha256: string; bytes: number }>()
  const captures = [...manifest.turns.flatMap((turn) => turn.code), ...manifest.checkpoint?.code ?? []]
  for (const { bundle } of captures) if (bundle?.kind === 'stored') bundles.set(bundle.sha256, { sha256: bundle.sha256, bytes: bundle.bytes })
  return [...bundles.values()]
}

/** The working repository of the session; null for a session with no checkout. */
export function workingRepositoryOf(manifest: SessionManifest): SessionManifestRepository | null {
  return manifest.repositories.find((repository) => repository.working) ?? null
}

/** The last head of a repository: at the checkpoint when it is newer than the last turn, else at the last turn that captured it. */
export function lastHeadOf(manifest: SessionManifest, repository: string): { sha: string | null; branch: string | null } | null {
  const checkpoint = checkpointIsNewer(manifest) ? manifest.checkpoint?.code.find((code) => code.repository === repository) : undefined
  if (checkpoint) return checkpoint.head
  for (const turn of [...manifest.turns].reverse()) {
    const code = turn.code.find((entry) => entry.repository === repository)
    if (code) return code.head
  }
  return null
}

/** True when the checkpoint was taken after the last turn ended. */
export function checkpointIsNewer(manifest: SessionManifest): boolean {
  return !!manifest.checkpoint && manifest.checkpoint.at > (manifest.turns.at(-1)?.endedAt ?? 0)
}
