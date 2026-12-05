import type { CloneCheckout, CloneStart, FolderCheckout, GitCheckout, Place, RunConfig, RunLocation } from '@solus/contracts/types'
import { sameGitCheckout, worktreeProjectRoot } from '@solus/contracts/types'
import { isChat, NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'


type Located = Pick<RunConfig, 'location'>

interface NewWorktreeRequest {
  baseBranch: string | null
  repositories?: string[] | null
}


export function runHost(run: Located): string
export function runHost(run: Located | null | undefined): string | undefined
export function runHost(run: Located | null | undefined): string | undefined {
  return run?.location.checkout.serverId
}

export function projectHome(run: Located | null | undefined): Place | null {
  return run?.location.project ?? null
}

export function homeHost(run: Located): string {
  return run.location.project?.serverId ?? run.location.checkout.serverId
}

export function projectRoot(run: Located | null | undefined): string | null {
  const path = run?.location.project?.path
  return path && path !== '~' ? path : null
}

export function checkoutPlace(run: Located | null | undefined): Place | null {
  if (!run) return null
  const { checkout, project } = run.location
  if (checkout.kind === 'new-chat') return null
  return checkout.kind === 'folder' ? { serverId: checkout.serverId, path: checkout.path } : project
}

export function workingPlace(run: Located | null | undefined): Place | null {
  return run ? workingPlaceOf(run.location) : null
}

export function runDirectoryName(run: Located): string {
  return checkoutPlace(run)?.path ?? NEW_CHAT_DIRECTORY
}

export function checkoutRoot(run: Located): string | null {
  return checkoutGit(run)?.repoRoot ?? checkoutPlace(run)?.path ?? null
}

export function checkoutHost(run: Located): string {
  return checkoutPlace(run)?.serverId ?? runHost(run)
}

export function isChatRun(run: Located | null | undefined): boolean {
  return isNewChat(run) || isChat(checkoutPlace(run)?.path)
}

export function isNewChat(run: Located | null | undefined): boolean {
  return run?.location.checkout.kind === 'new-chat'
}

export function checkoutGit(run: Located | null | undefined): GitCheckout | null {
  const checkout = run?.location.checkout
  return checkout?.kind === 'folder' ? checkout.git : null
}

export function pendingClone(run: Located | null | undefined): CloneCheckout | null {
  const checkout = run?.location.checkout
  return checkout?.kind === 'clone' ? checkout : null
}

export function cloneBaseBranch(run: Located | null | undefined): string | null {
  const clone = pendingClone(run)
  if (!clone) return null
  if (clone.start.kind === 'new-worktree') return clone.start.baseBranch
  return clone.start.kind === 'default-branch' ? clone.defaultBranch : null
}

export function isDispatch(run: Located | null | undefined): boolean {
  const project = run?.location.project
  return !!run && !!project && run.location.checkout.serverId !== project.serverId
}

export function startsWorktree(run: Located | null | undefined): boolean {
  return !!run && locationStartsWorktree(run.location)
}

export function worktreeBaseBranch(run: Located | null | undefined): string | null {
  const checkout = run?.location.checkout
  if (!checkout) return null
  if (checkout.kind === 'folder') return checkout.newWorktree?.baseBranch ?? null
  if (checkout.kind === 'new-chat') return null
  return checkout.start.kind === 'new-worktree' ? checkout.start.baseBranch : null
}

export function codebaseOf(run: Located | null | undefined): string | null {
  return run?.location.codebaseId ?? null
}

export function refusesCodebase(run: Located | null | undefined): boolean {
  return run?.location.noCodebase === true
}

export function worktreeRepositories(run: Located | null | undefined): string[] | null {
  const checkout = run?.location.checkout
  return checkout?.kind === 'folder' ? checkout.newWorktree?.repositories ?? null : null
}

export function samePlace(a: Place, b: Place): boolean {
  return a.serverId === b.serverId && a.path === b.path
}


export function newChatLocation(serverId: string): RunLocation {
  return { checkout: { kind: 'new-chat', serverId }, project: null, codebaseId: null }
}

export function folderLocation(
  place: Place,
  opts: { git?: GitCheckout | null; newWorktree?: NewWorktreeRequest | null; project?: Place } & Partial<CodebaseChoice> = {},
): RunLocation {
  if (place.path === NEW_CHAT_DIRECTORY) return newChatLocation(place.serverId)
  const git = opts.git ?? null
  const newWorktree = opts.newWorktree ? { baseBranch: opts.newWorktree.baseBranch, repositories: opts.newWorktree.repositories ?? null } : null
  return {
    checkout: { kind: 'folder', serverId: place.serverId, path: place.path, git, newWorktree },
    project: opts.project ?? projectOf(place, git),
    ...(opts.noCodebase ? { codebaseId: null, noCodebase: true as const } : { codebaseId: opts.codebaseId ?? null }),
  }
}

export function inheritedLocation(location: RunLocation, opts: { freshTask?: boolean } = {}): RunLocation {
  const { checkout } = location
  const project = location.project ?? undefined
  const codebase = codebaseChoiceOf(location)
  if (checkout.kind === 'new-chat' || (checkout.kind === 'folder' && isChat(checkout.path))) return newChatLocation(checkout.serverId)
  if (checkout.kind === 'clone') return project ? folderLocation(project, { project, ...codebase }) : newChatLocation(checkout.serverId)
  if (opts.freshTask) {
    const root = checkout.git?.repoRoot ?? (checkout.path !== '~' ? checkout.path : null)
    if (root) return folderLocation({ serverId: checkout.serverId, path: root }, { project, ...codebase })
    return folderLocation({ serverId: checkout.serverId, path: checkout.path }, { project, ...codebase })
  }
  return folderLocation({ serverId: checkout.serverId, path: checkout.path }, { git: checkout.git ? { ...checkout.git } : null, project, ...codebase })
}

export function remapHosts(location: RunLocation, remap: (serverId: string) => string): RunLocation {
  const { project } = location
  return {
    checkout: { ...location.checkout, serverId: remap(location.checkout.serverId) },
    project: project && { ...project, serverId: remap(project.serverId) },
    ...codebaseChoiceOf(location),
  }
}

export function savedLocation(location: RunLocation): RunLocation {
  const { checkout } = location
  return checkout.kind === 'folder' && checkout.path === NEW_CHAT_DIRECTORY ? newChatLocation(checkout.serverId) : location
}


export function openFolder(
  location: RunLocation,
  place: Place,
  opts: { git?: GitCheckout | null; keepProject?: boolean; keepCodebase?: boolean } = {},
): RunLocation {
  const next = folderLocation(place, {
    git: opts.git,
    newWorktree: locationStartsWorktree(location) ? { baseBranch: null } : null,
    project: opts.keepProject ? location.project ?? undefined : undefined,
  })
  if (next.checkout.kind === 'new-chat') return next
  const keepsCodebase = opts.keepCodebase || (!!next.project && !!location.project && samePlace(next.project, location.project))
  return keepsCodebase ? { ...next, ...codebaseChoiceOf(location) } : next
}

export function dispatchTo(location: RunLocation, serverId: string, repoKey: string): RunLocation {
  const { checkout } = location
  if (checkout.kind === 'new-chat') return location
  const defaultBranch = checkout.kind === 'folder' ? checkout.git?.targetBranch ?? null : checkout.defaultBranch
  return {
    checkout: {
      kind: 'clone',
      serverId,
      repoKey,
      defaultBranch,
      start: locationStartsWorktree(location) ? { kind: 'new-worktree', baseBranch: null } : { kind: 'default-branch' },
    },
    project: location.project,
    ...codebaseChoiceOf(location),
  }
}

export type StartChoice =
  | { kind: 'checkout' }
  | { kind: 'new-worktree'; baseBranch?: string }
  | { kind: 'worktree'; path: string; branch: string; targetBranch?: string | null; git?: GitCheckout | null }
  | { kind: 'branch'; git: GitCheckout }

export function chooseStart(location: RunLocation, choice: StartChoice): RunLocation {
  const { checkout } = location
  if (checkout.kind === 'new-chat') return location
  return checkout.kind === 'clone'
    ? chooseCloneStart(location, checkout, choice)
    : { ...location, checkout: chooseFolderStart(checkout, choice) ?? checkout }
}

function chooseCloneStart(location: RunLocation, checkout: CloneCheckout, choice: StartChoice): RunLocation {
  if (choice.kind === 'branch') return location
  const start: CloneStart = choice.kind === 'checkout'
    ? { kind: 'default-branch' }
    : choice.kind === 'worktree'
      ? { kind: 'worktree', path: choice.path, branch: choice.branch }
      : { kind: 'new-worktree', baseBranch: choice.baseBranch ?? null }
  return { ...location, checkout: { ...checkout, start } }
}

function chooseFolderStart(checkout: FolderCheckout, choice: StartChoice): FolderCheckout | null {
  const root = checkout.git?.repoRoot ?? worktreeProjectRoot(checkout.git?.worktreePath ?? checkout.path)
  switch (choice.kind) {
    case 'checkout':
      return { ...checkout, newWorktree: null }
    case 'new-worktree':
      return withNewWorktree(checkout, root, choice.baseBranch)
    case 'worktree':
      return {
        ...checkout,
        path: choice.git?.repoRoot ?? root,
        git: choice.git ?? {
          repoRoot: root,
          worktreePath: choice.path,
          branch: choice.branch,
          targetBranch: checkout.git?.targetBranch ?? choice.targetBranch ?? choice.branch,
        },
        newWorktree: null,
      }
    case 'branch':
      return {
        ...checkout,
        path: choice.git.repoRoot ?? root,
        git: choice.git,
        newWorktree: checkout.newWorktree ? { baseBranch: null, repositories: checkout.newWorktree.repositories ?? null } : null,
      }
  }
}

export function chooseCodebase(location: RunLocation, codebaseId: string | null): RunLocation {
  if ((location.codebaseId ?? null) === codebaseId) return location
  const { checkout } = location
  const reset = checkout.kind === 'folder' && checkout.newWorktree
    ? { ...checkout, newWorktree: { baseBranch: checkout.newWorktree.baseBranch, repositories: null } }
    : checkout
  const { noCodebase: _refused, ...kept } = location
  return { ...(codebaseId ? kept : location), checkout: reset, codebaseId }
}

export function refuseCodebase(location: RunLocation, refuses = true): RunLocation {
  const cleared = chooseCodebase(location, null)
  if ((cleared.noCodebase === true) === refuses) return cleared
  const { noCodebase: _refused, ...allowed } = cleared
  return refuses ? { ...cleared, noCodebase: true } : allowed
}

export function usedCodebase(location: RunLocation): RunLocation {
  const { checkout } = location
  if (location.codebaseId || location.noCodebase) return location
  if (checkout.kind === 'new-chat' || (checkout.kind === 'folder' && isChat(checkout.path))) return location
  return refuseCodebase(location)
}

export function chooseWorktreeRepositories(location: RunLocation, paths: string[] | null): RunLocation {
  const { checkout } = location
  if (checkout.kind !== 'folder' || !checkout.newWorktree) return location
  const current = checkout.newWorktree.repositories ?? null
  if (current === paths || (current && paths && current.length === paths.length && current.every((path, index) => path === paths[index]))) return location
  return { ...location, checkout: { ...checkout, newWorktree: { baseBranch: checkout.newWorktree.baseBranch, repositories: paths ? [...paths] : null } } }
}

export function adoptGit(
  location: RunLocation,
  place: Place,
  git: GitCheckout | null,
  request?: { baseBranch: string | null } | null,
): RunLocation {
  const { checkout, project } = location
  if (checkout.kind !== 'folder' || !project || !samePlace(place, folderWorkingPlace(checkout))) return location
  const newWorktree = request === undefined
    ? checkout.newWorktree
    : request && {
        baseBranch: request.baseBranch ?? (git ? null : checkout.newWorktree?.baseBranch ?? null),
        repositories: checkout.newWorktree?.repositories ?? null,
      }
  const nextProject = projectAfterGit(project, checkout, git)
  if (sameGitCheckout(checkout.git, git)
    && checkout.newWorktree?.baseBranch === newWorktree?.baseBranch
    && !checkout.newWorktree === !newWorktree
    && samePlace(nextProject, project)) return location
  return {
    ...location,
    checkout: { ...checkout, git, newWorktree },
    project: nextProject,
  }
}

export function workInStandIn(location: RunLocation, standInPath: string): RunLocation {
  const { checkout } = location
  if (checkout.kind !== 'folder') return location
  const moved = openFolder(location, { serverId: checkout.serverId, path: standInPath }, { keepProject: true })
  return chooseStart(moved, { kind: 'checkout' })
}

export function fileTasksOn(location: RunLocation, serverId: string): RunLocation {
  const { project } = location
  return project ? { ...location, project: { ...project, serverId } } : location
}

export function landClone(location: RunLocation, path: string): RunLocation {
  const { checkout, project } = location
  if (checkout.kind !== 'clone') return location
  const { start } = checkout
  const branch = start.kind === 'worktree'
    ? start.branch
    : start.kind === 'new-worktree'
      ? start.baseBranch
      : checkout.defaultBranch
  const folder: FolderCheckout = branch
    ? {
        kind: 'folder',
        serverId: checkout.serverId,
        path,
        git: { repoRoot: worktreeProjectRoot(path), branch, targetBranch: branch, worktreePath: path },
        newWorktree: null,
      }
    : {
        kind: 'folder',
        serverId: checkout.serverId,
        path,
        git: null,
        newWorktree: start.kind === 'new-worktree' ? { baseBranch: null, repositories: null } : null,
      }
  return { ...location, checkout: folder, project }
}


type CodebaseChoice = Pick<RunLocation, 'codebaseId' | 'noCodebase'>

function codebaseChoiceOf(location: RunLocation): CodebaseChoice {
  return location.noCodebase ? { codebaseId: null, noCodebase: true } : { codebaseId: location.codebaseId ?? null }
}

function withNewWorktree(checkout: FolderCheckout, root: string, baseBranch: string | undefined): FolderCheckout | null {
  const repositories = checkout.newWorktree?.repositories ?? null
  if (!checkout.git?.worktreePath) {
    return { ...checkout, newWorktree: { baseBranch: baseBranch ?? checkout.git?.targetBranch ?? null, repositories } }
  }
  const base = baseBranch ?? checkout.git.targetBranch
  if (!base) return null
  return {
    ...checkout,
    path: root,
    git: { repoRoot: root, branch: base, targetBranch: base },
    newWorktree: { baseBranch: base, repositories },
  }
}

function workingPlaceOf(location: RunLocation): Place | null {
  const { checkout, project } = location
  if (checkout.kind === 'new-chat') return null
  if (checkout.kind === 'clone') return project
  return folderWorkingPlace(checkout)
}

function folderWorkingPlace(checkout: FolderCheckout): Place {
  return { serverId: checkout.serverId, path: checkout.git?.worktreePath ?? checkout.path }
}

function projectAfterGit(project: Place, checkout: FolderCheckout, git: GitCheckout | null): Place {
  const ownsProject = project.serverId === checkout.serverId
  return ownsProject && git?.repoRoot ? { serverId: project.serverId, path: git.repoRoot } : project
}

function locationStartsWorktree(location: RunLocation): boolean {
  const { checkout } = location
  if (checkout.kind === 'new-chat') return false
  return checkout.kind === 'folder' ? !!checkout.newWorktree : checkout.start.kind === 'new-worktree'
}

function projectOf(place: Place, git: GitCheckout | null): Place {
  return { serverId: place.serverId, path: git?.repoRoot ?? worktreeProjectRoot(place.path) }
}
