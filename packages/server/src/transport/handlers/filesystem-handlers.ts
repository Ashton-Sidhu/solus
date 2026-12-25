import { assertPathInScope, pathScopeOf } from '../../data/sessions/guest-path-scope'
import { relativeHostPath } from '@solus/contracts/host-path'
import { basename, dirname, join, relative, resolve as pathResolve } from 'path'
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'fs/promises'
import { z } from 'zod'
import type { CreateDirectoryResult, DirectoryEntry, DirectoryListResult, ProjectContentSearchResult, ProjectFileMutationResult, ProjectFilesResult, WriteFileResult } from '@solus/contracts/types'
import { listFolders } from '../../project-config/projects-manifest'
import { createLogger } from '../../logger'
import { isInsideRoot } from '../../paths'
import { getFinder, refreshFinder } from '../../files/file-finder'
import { listFinderEntries } from '../../files/finder-entries'
import { searchFileRoots } from '../../files/file-search'
import type { SolusServer } from '../server'
import { browseFolder, browseTargetOf } from '../../files/file-browse'
import { compareFileNames } from '../../files/name-order'
import { searchProjectContentRoots } from '../../files/content-search'
import { expandHome } from '../../files/host-path'
import { projectRootForRequest, readFilePreview, resolvePreviewPath } from '../../files/file-preview'
import { isExternalCheckoutPath, listLinkedCheckoutFolders, resolveCheckoutLink } from '../../files/checkout-links'
import { directoriesHoldingFiles } from '../../files/project-listing'
import { applyProjectFileMutation } from '../../files/project-mutations'
import { applyHostPathMutation } from '../../files/host-path-mutations'
import { openInFileManager } from '../../platform/file-manager'
import { listIgnoredProjectFiles, readWorktreeIncludedFiles, setWorktreeIncluded } from '../../git/worktree-include'
import { gitOutputPath, runAsync } from '../../git/exec'

const log = createLogger('main', 'filesystem-handlers')

const worktreeIncludeChangesSchema = z.array(z.object({ path: z.string(), included: z.boolean() }).strict()).max(500)

async function checkoutRootOf(cwd: string): Promise<string> {
  const resolved = expandHome(cwd)
  return gitOutputPath(resolved, await runAsync('git', ['rev-parse', '--show-toplevel'], resolved))
}


const MAX_ANNOTATED_ENTRIES = 200

export function branchFromGitHead(head: string): string | undefined {
  const match = /^ref:\s*refs\/heads\/(.+)$/m.exec(head.trim())
  return match ? match[1].trim() : undefined
}

async function annotateEntries(entries: DirectoryEntry[]): Promise<void> {
  const projectPaths = new Set((await listFolders().catch(() => [])).map((project) => project.path))
  await Promise.all(entries.slice(0, MAX_ANNOTATED_ENTRIES).map(async (entry) => {
    if (!entry.isDir) return
    if (projectPaths.has(entry.path)) entry.isProject = true
    const gitPath = join(entry.path, '.git')
    const isRepo = await stat(gitPath).then(() => true).catch(() => false)
    if (!isRepo) return
    entry.isRepo = true
    const head = await readFile(join(gitPath, 'HEAD'), 'utf-8').catch(() => null)
    if (head) entry.branch = branchFromGitHead(head)
  }))
}

export function sortDirEntries(entries: { name: string; isDir: boolean }[]) {
  return entries.slice().sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return compareFileNames(a.name, b.name)
  })
}

const PROJECT_FILES_MAX_ENTRIES = 25_000

function normalizeFinderRelativePath(input: string): string {
  return input.replaceAll('\\', '/').replace(/\/+$/, '')
}

async function listIndexedProjectFiles(
  root: string,
  includeEmptyDirectories: boolean,
  includeLinkedDirectories: boolean,
): Promise<ProjectFilesResult> {
  const finder = await getFinder(root)
  if (!finder) {
    return { ok: false, root, error: 'Unable to index project files.' }
  }

  const result = await listFinderEntries(finder, PROJECT_FILES_MAX_ENTRIES + 2)
  if (!result.ok) {
    log.warn('project_files_mixed_search_failed', { root, error: result.error })
    return { ok: false, root, error: result.error }
  }

  const files: string[] = []
  const directories: string[] = []
  for (const entry of result.value.entries) {
    const relativePath = normalizeFinderRelativePath(entry.relativePath)
    if (!relativePath) continue
    if (entry.isDirectory) {
      if (includeEmptyDirectories || includeLinkedDirectories) directories.push(relativePath)
      continue
    }
    files.push(relativePath)
    if (files.length >= PROJECT_FILES_MAX_ENTRIES) {
      break
    }
  }

  files.sort(compareFileNames)

  const listing: ProjectFilesResult = {
    ok: true,
    root,
    files,
    truncated: result.value.totalMatched > PROJECT_FILES_MAX_ENTRIES,
    source: 'index',
  }
  if (includeEmptyDirectories) {
    const holders = directoriesHoldingFiles(files)
    listing.emptyDirectories = directories
      .filter(directory => !holders.has(directory))
      .map(directory => `${directory}/`)
      .sort(compareFileNames)
  }
  if (includeLinkedDirectories) {
    const linked = await listLinkedCheckoutFolders(root, ['', ...directories], PROJECT_FILES_MAX_ENTRIES - files.length)
    listing.linkedDirectories = linked.linkedDirectories
    listing.files.push(...linked.files)
    const holders = directoriesHoldingFiles(linked.files)
    listing.emptyDirectories = [...(listing.emptyDirectories ?? []), ...linked.folders.filter(folder => !holders.has(folder.slice(0, -1)))]
    listing.truncated ||= linked.truncated
  }
  return listing
}

const filesystemErrorSchema = z.object({ code: z.string().optional() })

function friendlyFsError(error: Error, fallback: string): string {
  const parsed = filesystemErrorSchema.safeParse(error)
  const code = parsed.success ? parsed.data.code : undefined
  if (code === 'EACCES' || code === 'EPERM') return 'You don’t have permission to open this folder.'
  if (code === 'ENOENT') return 'This folder no longer exists.'
  if (code === 'ENOTDIR') return 'This location is not a folder.'
  return fallback
}

async function writeFileNotFolder(target: string, payload: Buffer): Promise<void> {
  if ((await stat(target).catch(() => null))?.isDirectory()) {
    throw new Error(`EISDIR: illegal operation on a directory, open '${target}'`)
  }
  await writeFile(target, payload)
}

async function assertEditableCheckoutPath(root: string | null, rawRoot: string | null, path: string, hasSnapshot: boolean) {
  if (!hasSnapshot || !root || !rawRoot || !isInsideRoot(rawRoot, path)) return
  const editorPath = pathResolve(root, relative(rawRoot, path))
  const linked = await resolveCheckoutLink(root, editorPath, null).catch(() => null)
  if (linked?.hasExternalParent) throw new Error('Linked folders are read-only.')
}

export function registerFilesystemHandlers(server: SolusServer): void {
  server.register('listDirectory', async (args, handlerCtx) => {
    const [rawPath, showHidden, annotate, checkoutRoot] = args
    const resolved = expandHome(rawPath)
    assertPathInScope('listDirectory', handlerCtx.principal, resolved)
    const parent = dirname(resolved)

    try {
      const scope = pathScopeOf(handlerCtx.principal)
      const checkout = checkoutRoot ? expandHome(checkoutRoot) : scope
      if (checkout) assertPathInScope('listDirectory', handlerCtx.principal, checkout)
      const canonical = checkout ? (await resolveCheckoutLink(checkout, resolved, scope)).target : resolved
      const dirents = await readdir(canonical, { withFileTypes: true })
      const visible = showHidden ? dirents : dirents.filter(entry => !entry.name.startsWith('.'))
      const raw = await Promise.all(visible.map(async (entry) => {
        if (!entry.isSymbolicLink()) return { name: entry.name, isDir: entry.isDirectory() }
        const link = checkout ? await resolveCheckoutLink(checkout, join(resolved, entry.name), scope).catch(() => null) : null
        if (checkout && !link) return null
        const isDir = await stat(link?.target ?? join(canonical, entry.name)).then(target => target.isDirectory()).catch(() => false)
        return { name: entry.name, isDir }
      }))
      const sorted = sortDirEntries(raw.filter(entry => entry !== null))
      const entries: DirectoryEntry[] = sorted.map(e => ({ name: e.name, isDir: e.isDir, path: join(resolved, e.name) }))
      if (annotate) await annotateEntries(entries)
      return {
        entries,
        parentPath: parent === resolved ? null : parent,
        currentPath: resolved,
        error: null,
      } satisfies DirectoryListResult
    } catch (error) {
      return {
        entries: [],
        parentPath: parent === resolved ? null : parent,
        currentPath: resolved,
        error: error instanceof Error
          ? friendlyFsError(error, 'Couldn’t open this folder.')
          : 'Couldn’t open this folder.',
      } satisfies DirectoryListResult
    }
  })

  server.register('createDirectory', async (args) => {
    const [rawPath] = args
    const resolved = expandHome(rawPath)

    try {
      await mkdir(resolved, { recursive: true })
      return { path: resolved, error: null } satisfies CreateDirectoryResult
    } catch (error) {
      return {
        path: resolved,
        error: error instanceof Error
          ? friendlyFsError(error, 'Couldn’t create this folder.')
          : 'Couldn’t create this folder.',
      } satisfies CreateDirectoryResult
    }
  })

  server.register('openInFileManager', async (args) => {
    const [rawPath] = args
    return openInFileManager(expandHome(rawPath))
  })

  server.register('mutateHostPath', async (args) => {
    const [mutation] = args
    const result = await applyHostPathMutation(mutation)
    log.info('host_path_mutated', { op: mutation.op, ok: result.ok })
    return result
  })

  server.register('listProjectFiles', async (args, handlerCtx) => {
    const [ctx, request] = args
    const rawRoot = projectRootForRequest(ctx, request?.cwd)
    assertPathInScope('listProjectFiles', handlerCtx.principal, rawRoot)
    if (!rawRoot) {
      return { ok: false, error: 'No project directory is available.' } satisfies ProjectFilesResult
    }

    let root: string
    try {
      root = await realpath(rawRoot)
      const scope = pathScopeOf(handlerCtx.principal)
      if (scope !== null && (!scope || !isInsideRoot(await realpath(scope), root))) {
        return { ok: false, error: 'The folder is outside the shared checkout.' } satisfies ProjectFilesResult
      }
      const rootStat = await stat(root)
      if (!rootStat.isDirectory()) {
        return { ok: false, root, error: 'Project path is not a directory.' } satisfies ProjectFilesResult
      }
    } catch (err) {
      return {
        ok: false,
        root: rawRoot,
        error: err instanceof Error ? err.message : String(err),
      } satisfies ProjectFilesResult
    }

    return await listIndexedProjectFiles(root, request?.includeEmptyDirectories === true,
      request?.includeLinkedDirectories === true && pathScopeOf(handlerCtx.principal) === null)
  })

  server.register('mutateProjectFile', async (args) => {
    const [ctx, request] = args
    const rawRoot = projectRootForRequest(ctx, request?.cwd)
    if (!rawRoot) return { ok: false, error: 'No project directory is available.' } satisfies ProjectFileMutationResult

    let root: string
    try {
      root = await realpath(rawRoot)
    } catch {
      return { ok: false, error: 'The project directory is no longer reachable.' } satisfies ProjectFileMutationResult
    }
    const { mutation } = request
    const paths = mutation.op === 'rename' ? [mutation.path, mutation.toPath] : [mutation.path]
    for (const path of paths) {
      if (await isExternalCheckoutPath(root, pathResolve(root, path))) {
        return { ok: false, error: 'Linked folders are read-only.' } satisfies ProjectFileMutationResult
      }
    }
    return await applyProjectFileMutation(root, mutation)
  })

  server.register('listIgnoredProjectFiles', async (args, handlerCtx) => {
    const [cwd] = args
    assertPathInScope('listIgnoredProjectFiles', handlerCtx.principal, cwd)
    return listIgnoredProjectFiles(await checkoutRootOf(cwd))
  })

  server.register('setWorktreeIncluded', async (args, handlerCtx) => {
    const [cwd, rawChanges] = args
    assertPathInScope('setWorktreeIncluded', handlerCtx.principal, cwd)
    const changes = worktreeIncludeChangesSchema.parse(rawChanges)
    const root = await checkoutRootOf(cwd)
    const result = await setWorktreeIncluded(root, changes)
    log.info('worktree_include_changed', { root, changeCount: changes.length })
    return result
  })

  server.register('readWorktreeIncludedFiles', async (args, handlerCtx) => {
    const [cwd] = args
    assertPathInScope('readWorktreeIncludedFiles', handlerCtx.principal, cwd)
    return readWorktreeIncludedFiles(await checkoutRootOf(cwd))
  })

  server.register('searchFiles', async (args, handlerCtx) => {
    const [query, roots] = args
    for (const root of roots) assertPathInScope('searchFiles', handlerCtx.principal, root)
    const [workingDirectory] = roots
    if (!workingDirectory) return { files: [] }

    const target = browseTargetOf(query, workingDirectory)
    if (target) {
      assertPathInScope('searchFiles', handlerCtx.principal, target.directory)
      return { files: await browseFolder(target) }
    }

    return { files: await searchFileRoots(query, roots) }
  })

  server.register('searchProjectContents', async (args, handlerCtx) => {
    const [ctx, request] = args
    assertPathInScope('searchProjectContents', handlerCtx.principal, ctx.session.workingDirectory)
    const [first, ...others] = request?.roots ?? []
    const rawRoot = projectRootForRequest(ctx, first)
    if (!rawRoot) return { ok: false, error: 'No project directory is available.' } satisfies ProjectContentSearchResult
    for (const root of [rawRoot, ...others]) assertPathInScope('searchProjectContents', handlerCtx.principal, root)

    let root: string
    try {
      root = await realpath(rawRoot)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) } satisfies ProjectContentSearchResult
    }
    const otherRoots = await Promise.all(others.map(async (requested) => {
      const real = await realpath(requested).catch(() => null)
      return real && real !== root ? { requested, real } : null
    }))
    return searchProjectContentRoots(
      [{ requested: rawRoot, real: root }, ...otherRoots.filter((each) => each !== null)],
      request,
    )
  })

  server.register('readProjectFile', async (args, handlerCtx) => {
    const [ctx, request] = args
    assertPathInScope('readProjectFile', handlerCtx.principal, projectRootForRequest(ctx, request.cwd))
    return readFilePreview(ctx, request, pathScopeOf(handlerCtx.principal))
  })

  server.register('writeFile', async (args) => {
    const [ctx, request] = args
    const toHost = request?.destination === 'host'
    const rawRoot = toHost ? null : projectRootForRequest(ctx, request?.cwd)
    const requestedPath = request?.path ?? ''
    if (!requestedPath) {
      return { ok: false, path: requestedPath, error: 'No file path was provided.' } satisfies WriteFileResult
    }

    let root: string | null = null
    if (rawRoot) {
      try {
        root = await realpath(rawRoot)
      } catch (err) {
        return {
          ok: false,
          path: requestedPath,
          error: err instanceof Error ? err.message : String(err),
        } satisfies WriteFileResult
      }
    }

    const resolved = toHost ? expandHome(requestedPath) : resolvePreviewPath(requestedPath, root ?? undefined)
    let target = resolved

    try {
      target = await realpath(resolved)
    } catch {
      try {
        const parent = await realpath(dirname(resolved))
        target = pathResolve(parent, basename(resolved))
      } catch (err) {
        return {
          ok: false,
          path: resolved,
          error: err instanceof Error ? err.message : String(err),
        } satisfies WriteFileResult
      }
    }

    const insideRoot = root !== null && isInsideRoot(root, target)
    try {
      await assertEditableCheckoutPath(root, rawRoot, resolved, request.expectedContents !== undefined)
      if (request.expectedContents !== undefined) {
        const currentContents = await readFile(target, 'utf8')
        if (currentContents !== request.expectedContents) {
          return {
            ok: false,
            path: target,
            error: 'File changed on disk. Reload before saving.',
            conflict: true,
          } satisfies WriteFileResult
        }
      }
      const encoding = request.encoding === 'base64' ? 'base64' : 'utf8'
      const payload = Buffer.from(request.contents, encoding)
      await writeFileNotFolder(target, payload)
      if (root && insideRoot) await refreshFinder(root)
      return {
        ok: true,
        path: target,
        displayPath: root && insideRoot ? relativeHostPath(root, target) || basename(target) : target,
        size: payload.byteLength,
      } satisfies WriteFileResult
    } catch (err) {
      return {
        ok: false,
        path: target,
        error: err instanceof Error ? err.message : String(err),
      } satisfies WriteFileResult
    }
  })
}
