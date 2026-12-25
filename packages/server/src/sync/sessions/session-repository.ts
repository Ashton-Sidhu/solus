import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { z } from 'zod'
import { storageRepositoryName } from '../../data/storage-repository-name'
import { GitRemote, type CheckedPushResult } from '../git-storage/git-remote'
import { GitRepository, repositoryPath, type GitFileEntry } from '../git-storage/git-repository'
import { SESSION_MANIFEST_VERSION, sessionManifestSchema, storedCodeBundles, type SessionManifest, type SessionManifestThreadFile } from './session-manifest'


const GIT_TIMEOUT_MS = 10 * 60_000
const manifestVersionSchema = z.object({ schemaVersion: z.number() })

export function sessionRepositoryName(organizationId: string, sessionId: string): string {
  return storageRepositoryName('session', organizationId, sessionId)
}

const CODE_REFS = 'refs/solus/code/'

export function codeRef(sha256: string): string {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Invalid code bundle hash.')
  return `${CODE_REFS}${sha256}`
}
const CODE_COMMIT_DATE = '@1000000000 +0000'

export async function fileDigest(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return { sha256: hash.digest('hex'), bytes: (await stat(path)).size }
}

function storedBundles(manifest: SessionManifest | null): Set<string> {
  return new Set(storedCodeBundles(manifest).map((bundle) => bundle.sha256))
}

export interface TurnCommit {
  expectedHead: string | null
  message: string
  entries: GitFileEntry[]
  earlier?: Array<{ message: string; entries: GitFileEntry[] }>
}

export class SessionHeadMovedError extends Error {
  constructor() {
    super('The session repository changed before this commit.')
  }
}

export class UnsupportedSessionManifestError extends Error {
  constructor(version: number) {
    super(`This host cannot read session manifest version ${version}. It supports version ${SESSION_MANIFEST_VERSION}.`)
  }
}

export class SessionBundleDivergedError extends Error {
  constructor() { super('The session bundle is not a fast-forward of the local head.') }
}

export class SessionRepositories {
  constructor(private readonly root: string) {}

  named(name: string, signal?: AbortSignal): SessionRepository {
    return new SessionRepository(repositoryPath(this.root, 'session', name), signal)
  }
}

export class SessionRepository extends GitRepository {
  constructor(path: string, signal?: AbortSignal) {
    super(path, { signal, timeoutMs: GIT_TIMEOUT_MS, subject: 'session repository' })
  }

  async readManifest(commit: string): Promise<SessionManifest> {
    const manifest = JSON.parse(await this.readText(commit, 'manifest.json'))
    const { schemaVersion } = manifestVersionSchema.parse(manifest)
    if (schemaVersion !== SESSION_MANIFEST_VERSION) throw new UnsupportedSessionManifestError(schemaVersion)
    return sessionManifestSchema.parse(manifest)
  }

  async writeThreadFile(commit: string, threadId: string, file: SessionManifestThreadFile, outFile: string): Promise<void> {
    await rm(outFile, { force: true })
    await this.appendFiles(commit, file.parts.map((part) => `threads/${threadId}/${file.key}/${part}`), outFile)
  }

  async bundleSince(have: string | null, outFile: string): Promise<{ kind: 'written'; head: string } | { kind: 'current'; head: string | null } | { kind: 'diverged'; head: string | null }> {
    if (!isAbsolute(outFile)) throw new Error('The session bundle path must be absolute.')
    if (have && !/^[a-f0-9]{40}$/.test(have)) throw new Error('Invalid session repository head.')
    const head = await this.head()
    if (!head || head === have) return { kind: 'current', head }
    if (have && !await this.isAncestor(have, head)) return { kind: 'diverged', head }
    const known = storedBundles(have ? await this.readManifest(have).catch(() => null) : null)
    const present = new Set((await this.git(['for-each-ref', '--format=%(refname)', CODE_REFS])).split('\n').filter(Boolean))
    const codeRefs = [...storedBundles(await this.readManifest(head).catch(() => null))].filter((sha256) => !known.has(sha256)).map(codeRef).filter((ref) => present.has(ref))
    await this.git(['bundle', 'create', outFile, 'refs/heads/main', ...codeRefs, ...(have ? [`^${have}`] : [])])
    return { kind: 'written', head }
  }

  async fetchBundle(bundleFile: string, preserveLocalHead = false): Promise<string> {
    const localHead = await this.head()
    const staging = new SessionRepository(join(dirname(this.path), `${sessionRepositoryName('staging', randomUUID())}.git`), this.options.signal)
    try {
      await staging.init()
      if (localHead) await staging.borrowObjects(this.path)
      await staging.fetchMain(bundleFile)
      const incomingHead = (await staging.git(['rev-parse', 'FETCH_HEAD'])).trim()
      if (localHead && !preserveLocalHead && !await staging.isAncestor(localHead, incomingHead)) throw new SessionBundleDivergedError()
      if (!localHead) await this.init()
      await this.fetchMain(bundleFile)
      await this.git(['fetch', bundleFile, `+${CODE_REFS}*:${CODE_REFS}*`])
      if (localHead && preserveLocalHead) await this.git(['update-ref', `refs/solus/refused/${localHead}`, localHead])
      await this.setHead(incomingHead, localHead).catch(() => { throw new SessionBundleDivergedError() })
      return incomingHead
    } finally {
      await rm(staging.path, { recursive: true, force: true })
    }
  }

  async push(remote: string, commit: string, expectedHead: string | null, token?: string, signal?: AbortSignal): Promise<CheckedPushResult> {
    const git = await GitRemote.open({ gitDir: this.path, remote, token, signal, timeoutMs: 60 * 60_000 })
    try {
      const remoteHead = await git.remoteHead()
      if (remoteHead === commit) return { status: 'accepted', head: commit }
      const localHead = await this.head()
      if (remoteHead && localHead && await this.isAncestor(commit, remoteHead) && await this.isAncestor(remoteHead, localHead)) return { status: 'accepted', head: remoteHead }
      if (remoteHead && remoteHead !== expectedHead && !await git.repository.isAncestor(remoteHead, commit)) return { status: 'refused', head: remoteHead }
      return await git.checkedPush(commit, remoteHead)
    } finally { await git.close() }
  }

  async commit(turn: TurnCommit): Promise<string> {
    const head = await this.head()
    if (head !== turn.expectedHead) throw new SessionHeadMovedError()
    if (!head) await this.init()
    let commit = head
    for (const step of [...turn.earlier ?? [], turn]) {
      commit = await this.writeCommit({ parent: commit, message: step.message, entries: step.entries, keepParentFiles: true })
    }
    await this.setHead(commit!, head).catch(() => { throw new SessionHeadMovedError() })
    return commit!
  }

  async storeCodeBundle(file: string): Promise<{ sha256: string; bytes: number }> {
    const digest = await fileDigest(file)
    await this.init()
    const commit = await this.writeCommit({ parent: null, message: `Solus code bundle ${digest.sha256}`, entries: [{ path: 'bundle', file }],
      keepParentFiles: false, date: CODE_COMMIT_DATE })
    await this.git(['update-ref', codeRef(digest.sha256), commit])
    return digest
  }

  async hasCodeBundle(sha256: string): Promise<boolean> {
    return this.git(['rev-parse', '--verify', '--quiet', codeRef(sha256)]).then(() => true, () => false)
  }

  async writeCodeBundle(sha256: string, outFile: string): Promise<void> {
    const output = createWriteStream(outFile)
    try {
      await this.git(['cat-file', 'blob', `${codeRef(sha256)}:bundle`], { output })
    } finally {
      await new Promise<void>((resolve) => output.end(resolve))
    }
  }

  async commitsAfter(from: string | null, to: string): Promise<string[]> {
    return (await this.git(['rev-list', '--reverse', to, ...(from ? [`^${from}`] : [])])).split('\n').filter(Boolean)
  }

  async newObjectBytes(from: string | null, to: string): Promise<number> {
    const objects = await this.git(['rev-list', '--objects', '--no-object-names', to, ...(from ? [`^${from}`] : [])])
    if (!objects.trim()) return 0
    const sizes = await this.git(['cat-file', '--batch-check=%(objectsize)'], { input: objects })
    return sizes.split('\n').filter(Boolean).reduce((sum, size) => sum + Number(size), 0)
  }

  async manifestChange(commit: string): Promise<{ writesManifest: boolean; addedBundles: Array<{ sha256: string; bytes: number }> }> {
    const parent = await this.git(['rev-parse', '--verify', '--quiet', `${commit}^`]).then((sha) => sha.trim(), () => null)
    const [blob, parentBlob] = await Promise.all([commit, parent].map((sha) => sha
      ? this.git(['rev-parse', '--verify', '--quiet', `${sha}:manifest.json`]).then((id) => id.trim(), () => null) : null))
    if (!blob || blob === parentBlob) return { writesManifest: false, addedBundles: [] }
    const known = storedBundles(parent && parentBlob ? await this.readManifest(parent) : null)
    const addedBundles = storedCodeBundles(await this.readManifest(commit)).filter((bundle) => !known.has(bundle.sha256))
    return { writesManifest: true, addedBundles }
  }

  async firstManifestVersion(): Promise<number | null> {
    const first = (await this.git(['rev-list', '--reverse', 'refs/heads/main', '--', 'manifest.json']).catch(() => '')).split('\n')[0]
    return first ? (await this.readManifest(first)).schemaVersion : null
  }
}
