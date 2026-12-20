import { execFile, execFileSync, spawn as nodeSpawn, type ChildProcess } from 'child_process'
import { existsSync, mkdirSync, readdirSync } from 'fs'
import { mkdir, readdir, rm } from 'fs/promises'
import { homedir } from 'os'
import { basename, dirname, join } from 'path'
import { z } from 'zod'
import { AGENT_BIN, type AgentId, type CloneAuth, type CloneProtocol, type DispatchHistoryRoot, type GitCommitIdentity, type GithubDelegatedCredential, type HostCapabilities, type HostReadiness, type SetupAdoptProjectResult, type SetupAgent, type SetupAgentAuthCheckResult, type SetupCloneProjectRequest, type SetupCloneProjectResult, type SetupGithubRepo, type SetupGithubReposResult, type SetupLogEvent, type SetupSshAccessResult, type SetupStatusEvent, type SetupStepResult, type SetupStreamStep } from '@solus/contracts/types'
import { providerLoginConnected, readClaudeLogin, type LoginProbe, type ReadClaudeLogin } from '../../execution/seats/seat-login'
import type { SeatStore } from '../../execution/seats/seat-manager'
import { seatFor } from '../../admission/actor'
import type { SeatProvider } from '@solus/contracts/seats'
import { GithubConnectionRequiredError } from '../../providers/github/connection-required'
import { usesAccountIntegration } from '../../connection-credentials/connection-credentials'
import type { SolusServer, HandlerCtx } from '../server'
import type { Principal } from '../../admission/principal'
import type { HostEventPublisher } from '../events/host-event-publisher'
import { writeMissingCopiedFiles } from '../../git/worktree-include'
import { COPIED_FILE_MAX_BYTES, COPIED_FILES_MAX_TOTAL_BYTES } from '@solus/contracts/types'
import type { DispatchCheckoutPathOf, PrepareDispatchCheckout, RepositoryProgress } from '../../execution/sessions/dispatch-repository'
import { configuredAntigravityPath, resolveHostAntigravity, agentExecutables, findOnPath, launchedProcess, launchProcess, warmCliPath } from '../../cli-env'
import { runAsync } from '../../git/exec'
import { withBareRepositoryGuard } from '../../git/bare-repository-guard'
import { isGitUsable } from '../../git/git-availability'
import { gitCommandAuth } from '../../git/git-auth-env'
import { currentIdentity } from '../../connection-credentials/acting-scope'
import { githubCredentials, type GithubStoredToken } from '../../providers/github/credentials'
import { buildClient } from '../../providers/github/octokit'
import { hasGithubCliScopes, parseGithubScopes } from '@solus/contracts/github-auth'
import { hasInstalledVoiceModel } from '../../model-downloader'
import { setProjectsBaseDirectory } from '../../host/settings'
import { memberFoldersFor, projectsBaseDirectoryFor, projectsRootFor, setupProjectsRoot } from '../../workspace'
import { isInsideRoot } from '../../paths'
import { pathScopeOf } from '../../data/sessions/guest-path-scope'
import { listFolders, memberProjectPaths, recordProject } from '../../project-config/projects-manifest'
import { formContainerProjects } from '../../execution/sessions/session-project-formation'
import { resolveProjectKey } from '../../project-config/project-config'
import { expandHome } from '../../files/host-path'
import { sshConnectionOptions } from '../../platform/ssh'
import {
  applyCloneProtocol,
  buildPackageInstallCommand,
  commandExists,
  type InstallablePackage,
  isValidCloneHost,
  parseCloneUrlParts,
  resolveCloneDestination,
  validateCloneUrl,
} from './setup-commands'
import { safeProjectDirName } from '@solus/contracts/project-folder-name'
import { initRepository } from '../../git/git-init'
import { getDefaultBranch } from '../../git/worktree-manager'
import { GITHUB_CREDENTIAL_KEY, solusGitHelper } from '../../providers/github/git-credential'
import { DELEGATION_OWNER_CONFIG_KEY, DISPATCH_CLONE_CONFIG_KEY, dispatchCheckoutOwnerKey, dispatchCheckoutPath, isDispatchClone, resolveDispatchHistoryRoots, resolveDispatchWorktree } from '../../project-config/dispatch-checkouts'
import type { CheckoutService } from '../../git/checkout-service'
import { PARTIAL_CLONE_ARGS, ensureFullHistory } from '../../git/partial-clone'
import { hostFileManager } from '../../platform/file-manager'
import { antigravityBinaryOverride } from '../../updates/antigravity-update-status'
import type { AgentSoftware } from '../../updates/agent-software'
import { isProviderUpdateActive } from '@solus/contracts/host-update-types'

const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const MAX_SETUP_LOG_LINES = 1_000
const PROBE_TIMEOUT_MS = 2_000
const SSH_COMMAND_TIMEOUT_MS = 10_000
const GH_AUTH_TIMEOUT_MS = 10_000
const MAX_DISPATCH_HISTORY_REPO_KEYS = 32

const setupAgentSchema = z.enum(['claude', 'codex', 'agy'])
const delegatedCredentialSchema = z.object({
  accessToken: z.string(),
  login: z.string(),
}).strict()
const setupAgentRequestSchema = z.object({ agent: setupAgentSchema }).strict()
const dispatchRepositorySchema = z.object({
  cloneUrl: z.string(),
  credential: delegatedCredentialSchema.optional(),
  worktreePath: z.string().trim().min(1).optional(),
  baseBranch: z.string().trim().min(1).optional(),
  newWorktree: z.boolean().optional(),
  files: z.array(z.object({
    path: z.string().min(1),
    contentBase64: z.string().max(Math.ceil(COPIED_FILE_MAX_BYTES / 3) * 4),
  }).strict()).max(500)
    .refine((files) => files.reduce((total, file) => total + file.contentBase64.length, 0) <= Math.ceil(COPIED_FILES_MAX_TOTAL_BYTES / 3) * 4, 'The copied files are too large.')
    .optional(),
}).strict()
const setupCloneProjectSchema = z.object({
  cloneUrl: z.string(),
  name: z.string().optional(),
  destination: z.string().optional(),
  protocol: z.enum(['https', 'ssh']).optional(),
  clean: z.boolean().optional(),
  credential: delegatedCredentialSchema.optional(),
  partialClone: z.boolean().optional(),
}).strict()
const setupSyncProjectSchema = z.object({
  path: z.string(),
  cloneUrl: z.string(),
}).strict()
const setupAdoptProjectSchema = z.object({
  path: z.string(),
  cloneUrl: z.string().optional(),
}).strict()
const setupCreateProjectSchema = z.object({
  name: z.string().trim().min(1, 'Name the project.'),
  parent: z.string().trim().min(1).optional(),
}).strict()

interface LineBuffer {
  write(chunk: Buffer | string): void
  flush(): void
}

interface ProcessCommandSpec {
  command: string
  args: string[]
  display: string
}

export type SpawnProcess = (
  command: string,
  args: string[],
  options: Parameters<typeof nodeSpawn>[2],
) => ChildProcess

export interface SetupHandlerDeps extends AgentAuthProbeDeps {
  agents?: Readonly<Record<SetupAgent, Pick<AgentSoftware, 'install'> & Partial<Pick<AgentSoftware, 'status'>>>>
  checkouts?: CheckoutService
  events?: HostEventPublisher
  spawnProcess?: SpawnProcess
  hasCommand?: (command: string) => boolean
  loadGithubToken?: () => Promise<GithubStoredToken | null>
  registerProject?: (path: string) => Promise<string>
  projectsRoot?: () => string
  assertNewWorkAllowed?: () => void
  onActiveStepsChanged?: (count: number) => void
  seats?: Pick<SeatStore, 'status'>
}

export interface AgentAuthProbeDeps {
  resolveAgentBinary?: typeof whichAgentBinary
  hasClaudeAuth?: () => Promise<boolean>
  hasCodexAuth?: () => Promise<boolean>
  hasAntigravityAuth?: () => Promise<boolean>
  readClaudeLogin?: ReadClaudeLogin
}

const SETUP_AGENTS = {
  claude: { provider: 'claude-code', installStep: 'install-claude' },
  codex: { provider: 'codex', installStep: 'install-codex' },
  agy: { provider: 'antigravity', installStep: 'install-agy' },
} as const satisfies Record<SetupAgent, { provider: SeatProvider; installStep: SetupStreamStep }>

export type ProbedHostCapabilities = Required<Pick<HostCapabilities,
  'headless' | 'desktopHandlers' | 'agents' | 'dictation' | 'platform' | 'version' | 'projectCount' | 'agentAuth' | 'gitAuth'>>
  & Pick<HostCapabilities, 'projectsBaseDirectory' | 'projectsBaseDirectoryIsSet' | 'fileManager' | 'memberFolders'>

export interface CapabilityProbeOptions {
  headless: boolean
  desktopHandlers: boolean
  version: string
  principal?: Principal
}

export async function probeHostCapabilities(opts: CapabilityProbeOptions): Promise<ProbedHostCapabilities> {
  const [folders, claude, codex, agy, fileManager, claudeAuth, githubAuth] = await Promise.all([
    listFolders().catch(() => []),
    whichAgentBinary('claude-code'),
    whichAgentBinary('codex'),
    whichAgentBinary('antigravity'),
    hostFileManager(),
    hasClaudeAuth(),
    hasGithubAuth(),
  ])
  const projects = projectsVisibleTo(opts.principal, folders)
  const memberFolders = memberFoldersFor(opts.principal)
  return {
    headless: opts.headless,
    desktopHandlers: opts.desktopHandlers,
    agents: { claude: !!claude, codex: !!codex, agy: !!agy },
    dictation: hasInstalledVoiceModel(),
    platform: process.platform,
    fileManager,
    version: opts.version,
    projectCount: projects.length,
    agentAuth: { claude: claudeAuth },
    gitAuth: { github: githubAuth },
    ...ensureProjectsBaseDirectoryFor(opts.principal),
    ...(memberFolders.length > 0 && { memberFolders }),
  }
}

const commandOutputSchema = z.union([z.string(), z.instanceof(Buffer)]).optional().catch(undefined)
const commandFailureSchema = z.object({ stdout: commandOutputSchema, stderr: commandOutputSchema, message: z.string().optional().catch(undefined) }).catch({})

export function whichAgentBinary(agentId: AgentId): Promise<string | null> {
  const bin = AGENT_BIN[agentId]
  if (bin === 'agy') return resolveHostAntigravity()
  if (!bin) return Promise.resolve(null)
  const setupAgent = setupAgentSchema.safeParse(bin)
  const managed = setupAgent.success ? agentExecutables[setupAgent.data].binary : null
  if (managed) return Promise.resolve(managed)
  if (process.platform === 'win32') return warmCliPath().then((path) => findOnPath(bin, path))
  return new Promise((resolve) => {
    const run = launchProcess('which', [bin])
    execFile(run.file, run.args, { encoding: 'utf8', env: run.env, timeout: 3000 }, (error, stdout) => {
      resolve(error ? null : stdout.trim() || null)
    })
  })
}

export function hasClaudeAuth(succeeds?: LoginProbe): Promise<boolean> {
  return providerLoginConnected('claude-code', null, succeeds)
}

export function hasCodexAuth(): Promise<boolean> {
  return providerLoginConnected('codex', null)
}

export function hasAntigravityAuth(): Promise<boolean> {
  return providerLoginConnected('antigravity', null)
}

export async function hasGithubAuth(): Promise<boolean> {
  return !!(await safeLoadGithubToken())
}

export async function probeHostReadiness(
  hasCommand: (command: string) => boolean = commandExists,
  agentDeps: AgentAuthProbeDeps = {},
  projectsRoot: string = setupProjectsRoot(),
): Promise<HostReadiness> {
  const gitInstalled = isGitUsable({ recheck: true })
  const token = await safeLoadGithubToken()
  const ghCli = hasCommand('gh')
  return {
    platform: process.platform,
    home: homedir(),
    projectsRoot,
    git: {
      installed: gitInstalled,
      identity: gitInstalled ? readGitIdentity() : null,
      credentialHelper: gitInstalled && !!runProbe('git', ['config', '--global', '--get', GITHUB_CREDENTIAL_KEY]),
    },
    github: {
      solusToken: !!token,
      solusLogin: token?.login ?? null,
      solusScopes: token ? parseGithubScopes(token.scope) : undefined,
      ghCli,
      ghAuthenticated: ghCli && probeSucceeds('gh', ['auth', 'status']),
      ghLogins: ghCli ? (runProbe('gh', ['auth', 'status', '--hostname', 'github.com', '--json', 'hosts', '--jq', '.hosts["github.com"][] | select(.state == "success") | .login']) ?? '').split('\n').filter(Boolean) : [],
    },
    ssh: { publicKeys: listSshPublicKeys() },
    agents: {
      claude: await agentReadiness('claude', agentDeps),
      codex: await agentReadiness('codex', agentDeps),
      agy: await agentReadiness('agy', agentDeps),
    },
    installGit: gitInstalled ? null : buildPackageInstallCommand('git', { hasCommand }),
    installGh: ghCli ? null : buildPackageInstallCommand('gh', { hasCommand }),
  }
}

export function coerceSetupAgent(value: string): SetupAgent {
  const parsed = setupAgentSchema.safeParse(value)
  if (parsed.success) return parsed.data
  throw new Error('Unsupported setup agent.')
}







function ensureProjectsBaseDirectoryFor(principal: Principal | undefined) {
  const folder = projectsBaseDirectoryFor(principal)
  try { mkdirSync(folder.projectsBaseDirectory, { recursive: true }) } catch {}
  return folder
}

export function projectsVisibleTo<T extends { path: string }>(principal: Principal | undefined, projects: T[], hostRoot = setupProjectsRoot()): T[] {
  if (principal?.kind === 'guest') {
    const checkout = pathScopeOf(principal)
    return checkout ? projects.filter((project) => isInsideRoot(checkout, project.path)) : []
  }
  if (principal?.kind !== 'org-member') return projects
  const roots = [projectsRootFor(principal, hostRoot), ...memberProjectPaths(principal.userId)]
  return projects.filter((project) => roots.some((root) => isInsideRoot(root, project.path)))
}

export interface SetupDomain {
  prepareDispatchCheckout: PrepareDispatchCheckout
  dispatchCheckoutPathOf: DispatchCheckoutPathOf
}

export function registerSetupHandlers(server: SolusServer, deps: SetupHandlerDeps): SetupDomain {
  const checkouts = deps.checkouts
  const spawnProcess = deps.spawnProcess ?? nodeSpawn
  const hasCommand = deps.hasCommand ?? commandExists
  const loadStoredGithubToken = deps.loadGithubToken ?? (() => githubCredentials().accountToken())
  const projectsRoot = deps.projectsRoot ?? setupProjectsRoot
  const projectsRootOf = (ctx: HandlerCtx) => projectsRootFor(ctx.principal, projectsRoot())
  const registerProject = deps.registerProject ?? (async (path: string) => {
    await recordProject(path)
    return resolveProjectKey(path)
  })
  const agentDepsFor = (ctx: HandlerCtx): AgentAuthProbeDeps => {
    const seats = deps.seats
    if (!seats) return deps
    const seat = seatFor(ctx.actor)
    const connected = async (provider: SeatProvider) => (await seats.status(seat, provider)).state === 'connected'
    const resolveAgentBinary = async (provider: AgentId) => {
      const override = provider === 'antigravity' ? antigravityBinaryOverride(ctx.actor) : null
      if (!override) return (deps.resolveAgentBinary ?? whichAgentBinary)(provider)
      const env = currentIdentity().launchOptionsSync().env
      return configuredAntigravityPath(override, env.HOME ?? env.USERPROFILE, env.PATH ?? await warmCliPath())
    }
    return { ...deps, resolveAgentBinary, hasClaudeAuth: () => connected('claude-code'), hasCodexAuth: () => connected('codex'), hasAntigravityAuth: () => connected('antigravity') }
  }
  const activeSteps = new Set<SetupStreamStep>()
  let lastFailedCloneDestination: string | null = null

  const eventSink = (clientId: string | undefined) => ({
    emitStatus: (event: SetupStatusEvent) => {
      if (clientId) deps.events?.publish(clientId, 'setup.statusChanged', event)
    },
    emitLog: (event: SetupLogEvent) => {
      if (clientId) deps.events?.publish(clientId, 'setup.logAppended', event)
    },
  })

  server.register('resolveDispatchHistoryRoots', async (args, ctx): Promise<DispatchHistoryRoot[]> => {
    const [requestRepoKeys] = args
    const repoKeys = z.array(z.string()).parse(requestRepoKeys)
    if (repoKeys.length > MAX_DISPATCH_HISTORY_REPO_KEYS) {
      throw new Error(`Dispatch history is limited to ${MAX_DISPATCH_HISTORY_REPO_KEYS} repositories per request.`)
    }
    return resolveDispatchHistoryRoots(projectsRootOf(ctx), repoKeys)
  })

  server.register('setProjectsBaseDirectory', (args, ctx) => {
    const [path] = args
    setProjectsBaseDirectory(z.string().parse(path))
    const folder = ensureProjectsBaseDirectoryFor(ctx.principal)
    void deps.events?.broadcast('host.projectsBaseDirectoryChanged', {})
    return folder
  })

  server.register('setupInstallAgentCli', async (args, ctx) => {
    const { emitStatus, emitLog } = eventSink(ctx.clientId)
    const [request] = args
    const { agent: setupAgent, installation: selectedInstallation } = setupAgentRequestSchema.extend({ installation: z.enum(['native', 'existing']).optional() }).parse(request)
    const step = installStepForAgent(setupAgent)

    return runExclusive(step, async () => {
      try {
        const software = deps.agents?.[setupAgent]
        if (!software) throw new Error('Native agent installation is not available on this host.')
        emitStatus({ step, status: 'running' })
        emitLog({ step, line: selectedInstallation === 'existing'
          ? `Selecting the existing ${setupAgent} installation on this host.`
          : `Preparing the ${setupAgent} installation on this host.` })
        await software.install(selectedInstallation, setupAgent === 'agy' ? () => {
          if (antigravityBinaryOverride(ctx.actor)) throw new Error('Update the custom Antigravity binary with its installer.')
        } : undefined)
        emitStatus({ step, status: 'done' })
        const operation = software.status?.update
        return { step, status: 'done' as const, ...(isProviderUpdateActive(operation) && { providerUpdate: operation }) }
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        emitStatus({ step, status: 'failed', error })
        throw err
      }
    })
  })

  server.register('setupCheckAgentAuth', (args, ctx): Promise<SetupAgentAuthCheckResult> => {
    const [request] = args
    const { agent: setupAgent } = setupAgentRequestSchema.parse(request)
    return checkAgentAuth(setupAgent, agentDepsFor(ctx))
  })


  server.register('setupListGithubRepos', async (): Promise<SetupGithubReposResult> => {
    if (!(await hasGithubAuth())) return { connected: false }

    const client = await buildClient(githubCredentials())
    const res = await client.rest.repos.listForAuthenticatedUser({
      affiliation: 'owner,collaborator,organization_member',
      sort: 'updated',
      direction: 'desc',
      per_page: 50,
    })
    const repos: SetupGithubRepo[] = res.data.map((repo) => ({
      name: repo.name,
      fullName: repo.full_name,
      private: repo.private,
      cloneUrl: repo.clone_url,
      updatedAt: repo.updated_at ?? repo.pushed_at ?? '',
    }))
    return { connected: true, repos }
  })

  server.register('setupHostReadiness', async (_args, ctx): Promise<HostReadiness> => {
    const [readiness, github] = await Promise.all([
      probeHostReadiness(hasCommand, agentDepsFor(ctx), projectsRootOf(ctx)),
      currentIdentity().github(),
    ])
    if (!github) return readiness
    const memberIdentity = github.kind === 'connected' ? { name: github.login, email: `${github.login}@users.noreply.github.com` } : null
    return { ...readiness, git: { ...readiness.git, identity: memberIdentity } }
  })

  server.register('setupInstallGit', (_args, ctx) => {
    return installPackage('git', 'install-git', 'git', ctx.clientId)
  })

  server.register('setupInstallGh', (_args, ctx) => {
    return installPackage('gh', 'install-gh', 'the GitHub CLI', ctx.clientId)
  })

  async function installPackage(
    pkg: InstallablePackage,
    step: SetupStreamStep,
    label: string,
    clientId: string | undefined,
  ) {
    const { emitStatus, emitLog } = eventSink(clientId)
    const spec = buildPackageInstallCommand(pkg, { hasCommand })
    if (!spec) throw new Error(`No package manager was found on this host. Install ${label} manually, then re-check.`)
    if (!spec.autoRunnable) {
      throw new Error(`Solus can’t run this without elevation. Run it on the host, then re-check:\n${spec.display}`)
    }

    return runExclusive(step, async () => {
      emitLog({ step, line: `Running ${spec.display}` })
      try {
        return await runSetupProcess({ step, spec, spawnProcess, emitStatus, emitLog })
      } catch (err) {
        emitStatus({ step, status: 'failed', error: err instanceof Error ? err.message : String(err) })
        throw err
      }
    })
  }

  server.register('setupSetGitIdentity', (args): GitCommitIdentity => {
    const [request] = args
    const { name, email } = z.object({ name: z.string(), email: z.string() }).strict().parse(request)
    const identity = {
      name: coerceConfigValue(name, 'Name'),
      email: coerceConfigValue(email, 'Email'),
    }
    for (const [key, value] of [['user.name', identity.name], ['user.email', identity.email]]) {
      const run = launchProcess('git', withBareRepositoryGuard('git', ['config', '--global', key, value]))
      execFileSync(run.file, run.args, { env: run.env, timeout: PROBE_TIMEOUT_MS })
    }
    return identity
  })

  server.register('setupCheckSshAccess', (args): SetupSshAccessResult => {
    const [request] = args
    const { host } = z.object({ host: z.string().optional() }).strict().parse(request)
    const target = host?.trim() || 'github.com'
    if (!isValidCloneHost(target)) throw new Error('That is not a valid host name.')

    let output = ''
    try {
      const run = launchProcess('ssh', [...sshConnectionOptions(), '-T', `git@${target}`])
      output = execFileSync(run.file, run.args, { encoding: 'utf8', env: run.env, timeout: SSH_COMMAND_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] })
      return { host: target, ok: true, message: output.trim() || `Connected to ${target}.` }
    } catch (err) {
      const failure = commandFailureSchema.parse(err)
      output = [failure.stdout, failure.stderr].map((part) => part?.toString() ?? '').join('\n').trim()
      const ok = /successfully authenticated/i.test(output)
      return { host: target, ok, message: output || failure.message || `Couldn’t reach ${target} over SSH.` }
    }
  })

  server.register('setupAuthorizeGhCli', async () => {
    const token = await safeLoadGithubToken()
    if (!token) throw new Error('Connect GitHub on this host before authorizing the gh CLI.')
    if (!hasCommand('gh')) throw new Error('The GitHub CLI (gh) is not installed on this host.')
    if (!hasGithubCliScopes(parseGithubScopes(token.scope))) {
      throw new Error('Reconnect GitHub on this host to grant the scopes required by the gh CLI.')
    }

    const run = launchProcess('gh', ['auth', 'login', '--with-token'])
    execFileSync(run.file, run.args, {
      input: `${token.accessToken}\n`,
      env: run.env,
      timeout: GH_AUTH_TIMEOUT_MS,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return { ok: true } as const
  })

  server.register('setupInstallGitCredentialHelper', () => {
    const helper = solusGitHelper([])
    if (!helper) throw new Error('The Solus CLI was not found on this host, so git has nothing to ask for credentials.')
    const run = launchProcess('git', withBareRepositoryGuard('git', ['config', '--global', GITHUB_CREDENTIAL_KEY, helper]))
    execFileSync(run.file, run.args, {
      env: run.env,
      timeout: PROBE_TIMEOUT_MS,
    })
    return { ok: true } as const
  })

  const dispatchCheckoutPathOf: DispatchCheckoutPathOf = async (repository, caller) => {
    requireDispatchDevice(caller.deviceId)
    const repoKey = cloneRepoKey(validateCloneUrl(dispatchRepositorySchema.parse(repository).cloneUrl).cloneUrl)
    if (!repoKey) throw new Error('The clone URL must name both an owner and repository.')
    return dispatchCheckoutPath(projectsRootFor(caller.principal, projectsRoot()), repoKey)
  }

  // eslint-disable-next-line complexity
  const prepareDispatchCheckout: PrepareDispatchCheckout = async (repository, caller, progress, mode) => {
    const checkoutPath = await dispatchCheckoutPathOf(repository, caller)
    const ownerKey = dispatchCheckoutOwnerKey(caller.principal, requireDispatchDevice(caller.deviceId))
    const { cloneUrl, credential: rawCredential, worktreePath, baseBranch, newWorktree, files = [] } = dispatchRepositorySchema.parse(repository)
    if (mode !== 'repository' && !worktreePath && !newWorktree && !checkouts) throw new Error('The checkout service is not available')
    const credential = coerceDelegatedCredential(rawCredential)
    const parsed = validateCloneUrl(cloneUrl)

    const configure = async (path: string): Promise<void> => {
      if (credential && currentIdentity().isHost && await isDispatchClone(path)) configureDelegatedCheckout(path, ownerKey, credential)
    }
    const choose = async (path: string): Promise<string> => {
      await ensureFullHistory(path)
      if (mode === 'repository') return path
      if (worktreePath) return resolveDispatchWorktree(path, worktreePath)
      if (newWorktree) return path
      const branch = baseBranch ?? await getDefaultBranch(path)
      return (await checkouts!.ensureBranch(path, branch)).worktreePath ?? path
    }
    const prepare = async (path: string): Promise<string> => {
      if (files.length === 0) return choose(path)
      let written = await isDispatchClone(path) ? await writeMissingCopiedFiles(path, files) : 0
      const runPath = await choose(path)
      if (runPath !== path) written += await writeMissingCopiedFiles(runPath, files)
      progress.onOutput(`Copied ${written} of ${files.length} files from .worktreeinclude`, false)
      return runPath
    }

    if (runProbe('git', ['-C', checkoutPath, 'rev-parse', '--show-toplevel'])) {
      await adoptProject(checkoutPath, parsed.cloneUrl)
      await configure(checkoutPath)
      return prepare(checkoutPath)
    }

    const cloneRequest = {
      cloneUrl: parsed.cloneUrl,
      destination: checkoutPath,
      partialClone: true,
    }
    if (credential) Object.assign(cloneRequest, { credential })
    const sink = {
      emitStatus: () => {},
      emitLog: (event: SetupLogEvent) => progress.onOutput(event.line, false),
    }
    const result = await cloneProject(cloneRequest, projectsRootFor(caller.principal, projectsRoot()), sink, progress)
    setLocalGitConfig(result.path, DISPATCH_CLONE_CONFIG_KEY, 'true')
    await configure(result.path)
    return prepare(result.path)
  }

  server.register('setupCloneProject', async (args, ctx): Promise<SetupCloneProjectResult> => {
    const [request] = args
    const cloned = await cloneProject(request, projectsRootOf(ctx), eventSink(ctx.clientId), ctx.abortSignal
      ? { signal: ctx.abortSignal, onOutput: () => {} }
      : undefined)
    await formContainerProjects(cloned.path, ctx.actor)
    return cloned
  })

  async function cloneProject(
    request: SetupCloneProjectRequest,
    hostProjectsRoot: string,
    sink: { emitStatus(event: SetupStatusEvent): void; emitLog(event: SetupLogEvent): void },
    progress?: RepositoryProgress,
  ): Promise<SetupCloneProjectResult> {
    const { emitStatus, emitLog } = sink
    const { cloneUrl, name, destination, protocol, clean, credential: rawCredential, partialClone } = setupCloneProjectSchema.parse(request)
    const credential = coerceDelegatedCredential(rawCredential)
    const parsed = validateCloneUrl(cloneUrl)
    const actsAsMember = !currentIdentity().isHost
    const selectedProtocol = credential || actsAsMember ? 'https' : protocol
    const githubHttpsFirst = !selectedProtocol
      && /^https:\/\/github\.com(?::443)?\//i.test(parsed.cloneUrl)
      && cloneRepoKey(parsed.cloneUrl) !== null
    const firstProtocol = selectedProtocol ?? (githubHttpsFirst ? 'https' : 'ssh')
    const retryProtocol = selectedProtocol ? null : (githubHttpsFirst ? 'ssh' : 'https')
    const step: SetupStreamStep = 'clone'

    return runExclusive(step, async () => {
      if (clean === true && lastFailedCloneDestination) {
        await rm(lastFailedCloneDestination, { recursive: true, force: true })
        lastFailedCloneDestination = null
      }
      const targetPath = resolveCloneDestination({
        destination: destination?.trim() ? expandHome(destination.trim()) : undefined,
        name,
        repoName: parsed.repoName,
        projectsRoot: hostProjectsRoot,
      })
      await assertEmptyDestination(targetPath)
      const targetExistedBeforeClone = existsSync(targetPath)

      const parent = dirname(targetPath)
      await mkdir(parent, { recursive: true })
      const cloneWith = async (attemptProtocol: CloneProtocol): Promise<CloneAuth> => {
        const attemptUrl = applyCloneProtocol(parsed.cloneUrl, attemptProtocol)
        const isHttps = attemptProtocol === 'https'
        const attemptParts = parseCloneUrlParts(attemptUrl)
        const isGithubHttps = isHttps && attemptParts?.host.toLowerCase() === 'github.com'
        const token = credential ?? (
          isGithubHttps
            ? await safeLoadGithubToken(loadStoredGithubToken)
            : null
        )
        try {
          return await attemptClone({
            step,
            attemptUrl,
            parent,
            targetPath,
            isHttps,
            token,
            partialClone: partialClone === true,
            spawnProcess,
            emitStatus,
            emitLog,
            progress,
          })
        } catch (error) {
          if (isGithubHttps && !githubHttpsFirst && !token && usesAccountIntegration()) {
            throw new GithubConnectionRequiredError()
          }
          throw error
        }
      }

      let auth: CloneAuth
      try {
        auth = await cloneWith(firstProtocol).catch(async (error: Error) => {
          if (!retryProtocol || progress?.signal.aborted || (githubHttpsFirst && !isGithubHttpsAuthFailure(error))) throw error
          await prepareDestinationForCloneRetry(targetPath, targetExistedBeforeClone, firstProtocol, retryProtocol)
          emitLog({ step, line: `${firstProtocol.toUpperCase()} clone failed; trying ${retryProtocol.toUpperCase()}.` })
          try {
            return await cloneWith(retryProtocol)
          } catch (retryError) {
            if (!githubHttpsFirst) throw retryError
            const detail = retryError instanceof Error ? retryError.message : String(retryError)
            throw new Error(`HTTPS clone failed:\n${error.message}\n\nSSH clone failed:\n${detail}`)
          }
        })
      } catch (error) {
        if (!targetExistedBeforeClone && existsSync(targetPath)) {
          lastFailedCloneDestination = targetPath
        }
        emitStatus({ step, status: 'failed', error: error instanceof Error ? error.message : String(error) })
        throw error
      }

      lastFailedCloneDestination = null
      return { path: targetPath, projectKey: await registerProject(targetPath), auth }
    })
  }

  function configureDelegatedCheckout(
    checkoutPath: string,
    ownerKey: string,
    credential: GithubDelegatedCredential,
  ): void {
    githubCredentials().delegate(ownerKey, credential)
    const helper = solusGitHelper(['--delegation', ownerKey])
    if (!helper) throw new Error('The Solus CLI was not found on this host, so git has nothing to ask for credentials.')
    setLocalGitConfig(checkoutPath, GITHUB_CREDENTIAL_KEY, helper)
    setLocalGitConfig(checkoutPath, 'user.name', credential.login)
    setLocalGitConfig(checkoutPath, 'user.email', `${credential.login}@users.noreply.github.com`)
    setLocalGitConfig(checkoutPath, DELEGATION_OWNER_CONFIG_KEY, ownerKey)
  }

  server.register('setupSyncProject', async (args): Promise<SetupAdoptProjectResult> => {
    const [request] = args
    const { path, cloneUrl } = setupSyncProjectSchema.parse(request)
    const rawPath = path.trim()
    if (!rawPath) throw new Error('A checkout path is required.')
    const checkoutPath = expandHome(rawPath)
    const expected = cloneRepoKey(validateCloneUrl(cloneUrl).cloneUrl)
    const origin = runProbe('git', ['-C', checkoutPath, 'config', '--get', 'remote.origin.url'])
    const actual = origin ? cloneRepoKey(origin) : null
    if (!runProbe('git', ['-C', checkoutPath, 'rev-parse', '--show-toplevel'])) {
      throw new Error(`There’s no git checkout at ${checkoutPath}.`)
    }
    if (!expected || !actual || actual !== expected) {
      throw new Error(`The git checkout at ${checkoutPath} does not match ${expected ?? 'the selected repository'}.`)
    }

    try {
      await runAsync('git', ['pull', '--ff-only'], checkoutPath, { timeout: 120_000, env: { GIT_TERMINAL_PROMPT: '0' } })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Couldn’t update ${checkoutPath}: ${message}`)
    }
    return { path: checkoutPath, projectKey: await registerProject(checkoutPath) }
  })

  server.register('setupAdoptProject', async (args, ctx): Promise<SetupAdoptProjectResult> => {
    const [request] = args
    const { path, cloneUrl } = setupAdoptProjectSchema.parse(request)
    const adopted = await adoptProject(path, cloneUrl)
    await formContainerProjects(adopted.path, ctx.actor)
    return adopted
  })

  async function adoptProject(path: string, cloneUrl: string | undefined): Promise<SetupAdoptProjectResult> {
    const rawPath = path.trim()
    if (!rawPath) throw new Error('A checkout path is required.')
    const checkoutPath = expandHome(rawPath)
    const checkoutRoot = runProbe('git', ['-C', checkoutPath, 'rev-parse', '--show-toplevel'])
    if (!checkoutRoot) throw new Error(`There’s no git checkout at ${checkoutPath}.`)

    if (cloneUrl?.trim()) {
      const expected = cloneRepoKey(validateCloneUrl(cloneUrl).cloneUrl)
      if (!expected) throw new Error('The clone URL must name both an owner and repository.')
      const origin = runProbe('git', ['-C', checkoutPath, 'config', '--get', 'remote.origin.url'])
      if (!origin) {
        throw new Error(`The git checkout at ${checkoutPath} has no origin configured.`)
      }
      const actual = cloneRepoKey(origin)
      if (!actual || actual !== expected) {
        throw new Error(`The git checkout at ${checkoutPath} has origin ${origin}, not ${expected}.`)
      }
    }

    return { path: checkoutPath, projectKey: await registerProject(checkoutPath) }
  }

  server.register('setupCreateProject', async (args, ctx): Promise<SetupAdoptProjectResult> => {
    const [request] = args
    const { name, parent } = setupCreateProjectSchema.parse(request)
    const projectPath = join(parent ? expandHome(parent) : projectsRootOf(ctx), safeProjectDirName(name))
    if (existsSync(projectPath)) throw new Error(`${projectPath} already exists. Choose another name.`)
    await mkdir(projectPath, { recursive: true })
    try {
      await initRepository(projectPath)
    } catch (err) {
      await rm(projectPath, { recursive: true, force: true })
      throw err
    }
    const projectKey = await registerProject(projectPath)
    await formContainerProjects(projectPath, ctx.actor)
    return { path: projectPath, projectKey }
  })

  async function runExclusive<T>(step: SetupStreamStep, task: () => Promise<T>): Promise<T> {
    deps.assertNewWorkAllowed?.()
    if (activeSteps.has(step)) throw new Error(`Setup step "${step}" is already running.`)
    activeSteps.add(step)
    deps.onActiveStepsChanged?.(activeSteps.size)
    try {
      return await task()
    } finally {
      activeSteps.delete(step)
      deps.onActiveStepsChanged?.(activeSteps.size)
    }
  }

  return { prepareDispatchCheckout, dispatchCheckoutPathOf }
}

function installStepForAgent(agent: SetupAgent): SetupStreamStep {
  return SETUP_AGENTS[agent].installStep
}

async function agentReadiness(agent: SetupAgent, deps: AgentAuthProbeDeps = {}): Promise<HostReadiness['agents'][SetupAgent]> {
  const check = await checkAgentAuth(agent, deps)
  const readiness: HostReadiness['agents'][SetupAgent] = { installed: check.installed, signedIn: check.installed && check.authenticated === true }
  if (agent !== 'claude' || !readiness.signedIn) return readiness
  const loginEndsAt = (await (deps.readClaudeLogin ?? readClaudeLogin)(null).catch(() => null))?.loginEndsAt
  if (loginEndsAt !== undefined) readiness.loginEndsAt = loginEndsAt
  return readiness
}

async function checkAgentAuth(agent: SetupAgent, deps: AgentAuthProbeDeps = {}): Promise<SetupAgentAuthCheckResult> {
  const resolveBinary = deps.resolveAgentBinary ?? whichAgentBinary
  const checkAuth = {
    claude: deps.hasClaudeAuth ?? hasClaudeAuth,
    codex: deps.hasCodexAuth ?? hasCodexAuth,
    agy: deps.hasAntigravityAuth ?? hasAntigravityAuth,
  } satisfies Record<SetupAgent, () => Promise<boolean>>
  const installed = !!await resolveBinary(SETUP_AGENTS[agent].provider)
  return {
    agent,
    installed,
    authenticated: installed ? await checkAuth[agent]() : false,
  }
}

function requireDispatchDevice(deviceId: string | undefined): string {
  if (!deviceId) throw new Error('Dispatch checkouts require a paired device. Pair this client with the host, then try again.')
  return deviceId
}

function coerceDelegatedCredential(value: GithubDelegatedCredential | undefined): GithubDelegatedCredential | undefined {
  if (!value) return undefined
  const { accessToken, login } = value
  const normalized = { accessToken: accessToken.trim(), login: login.trim() }
  return normalized.accessToken && normalized.login ? normalized : undefined
}

function coerceConfigValue(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(`${label} is required.`)
  if (trimmed.length > 200 || [...trimmed].some((character) => character === '\r' || character === '\n' || character === '\0')) {
    throw new Error(`${label} contains characters git can’t store.`)
  }
  return trimmed
}

function cloneRepoKey(cloneUrl: string): string | null {
  const parts = parseCloneUrlParts(cloneUrl)
  if (!parts) return null
  const repoPath = parts.repoPath.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '')
  if (!repoPath.includes('/')) return null
  return `${parts.host}/${repoPath}`.toLowerCase()
}

function setLocalGitConfig(checkoutPath: string, key: string, value: string): void {
  const run = launchProcess('git', withBareRepositoryGuard('git', ['-C', checkoutPath, 'config', '--local', key, value]))
  execFileSync(run.file, run.args, { env: run.env, timeout: PROBE_TIMEOUT_MS })
}

function runProbe(command: string, args: string[]): string | null {
  try {
    const run = launchProcess(command, withBareRepositoryGuard(command, args))
    const out = execFileSync(run.file, run.args, {
      encoding: 'utf8',
      env: run.env,
      timeout: PROBE_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return out.trim() || null
  } catch {
    return null
  }
}

function probeSucceeds(command: string, args: string[]): boolean {
  try {
    const run = launchProcess(command, withBareRepositoryGuard(command, args))
    execFileSync(run.file, run.args, {
      env: run.env,
      timeout: PROBE_TIMEOUT_MS,
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    return true
  } catch {
    return false
  }
}

function readGitIdentity(): GitCommitIdentity | null {
  const name = runProbe('git', ['config', '--global', '--get', 'user.name'])
  const email = runProbe('git', ['config', '--global', '--get', 'user.email'])
  return name && email ? { name, email } : null
}

function listSshPublicKeys(): string[] {
  try {
    return readdirSync(join(homedir(), '.ssh')).filter((name) => name.endsWith('.pub')).sort()
  } catch {
    return []
  }
}

async function safeLoadGithubToken(
  loader: () => Promise<GithubStoredToken | null> = () => githubCredentials().accountToken(),
): Promise<GithubStoredToken | null> {
  try {
    return await loader()
  } catch {
    return null
  }
}

class SetupProcessExitError extends Error {}

function isGithubHttpsAuthFailure(error: Error): boolean {
  if (!(error instanceof SetupProcessExitError)) return false
  return /^fatal: (?:Authentication failed for |could not read (?:Username|Password) for |unable to access .+: The requested URL returned error: 401$)/im.test(error.message)
    || /^remote: (?:Invalid username or token\.|Password authentication is not supported for Git operations\.)/im.test(error.message)
}

async function attemptClone(opts: {
  step: SetupStreamStep
  attemptUrl: string
  parent: string
  targetPath: string
  isHttps: boolean
  token: { accessToken: string } | null
  partialClone: boolean
  spawnProcess: SpawnProcess
  emitStatus(event: SetupStatusEvent): void
  emitLog(event: SetupLogEvent): void
  progress?: RepositoryProgress
}): Promise<CloneAuth> {
  const {
    step, attemptUrl, parent, targetPath, isHttps, token, partialClone,
    spawnProcess, emitStatus, emitLog, progress,
  } = opts
  const cloneArgs = partialClone ? PARTIAL_CLONE_ARGS : []
  const auth = gitCommandAuth({ isHttps, token: token?.accessToken ?? null })
  const spec: ProcessCommandSpec = {
    command: 'git',
    args: withBareRepositoryGuard('git', [...auth.args, 'clone', '--progress', ...cloneArgs, '--', attemptUrl, basename(targetPath)]),
    display: ['git clone --progress', ...cloneArgs, '--', attemptUrl, basename(targetPath)].join(' '),
  }
  emitLog({ step, line: `Cloning ${attemptUrl} into ${targetPath}` })
  await runSetupProcess({
    step,
    spec,
    spawnProcess,
    emitStatus,
    emitLog,
    cwd: parent,
    emitFailureStatus: false,
    env: auth.env,
    progress,
  })
  return isHttps ? (token ? 'token' : 'anonymous') : 'ssh'
}

async function assertEmptyDestination(target: string): Promise<void> {
  const contents = await readdir(target).catch(() => null)
  if (contents === null) return
  if (contents.length > 0) {
    throw new Error(`${target} already exists and is not empty. Choose another folder or remove it first.`)
  }
}

async function prepareDestinationForCloneRetry(
  target: string,
  existedBeforeClone: boolean,
  attempted: CloneProtocol,
  next: CloneProtocol,
): Promise<void> {
  if (!existsSync(target)) return
  if (!existedBeforeClone) {
    await rm(target, { recursive: true, force: true })
    return
  }
  const contents = await readdir(target)
  if (contents.length === 0) return
  throw new Error(
    `${attempted.toUpperCase()} left files in ${target}. The folder already existed. Empty it before trying ${next.toUpperCase()}.`,
  )
}

async function runSetupProcess(opts: {
  step: SetupStreamStep
  spec: ProcessCommandSpec
  spawnProcess: SpawnProcess
  emitStatus(event: SetupStatusEvent): void
  emitLog(event: SetupLogEvent): void
  cwd?: string
  env?: NodeJS.ProcessEnv
  emitFailureStatus?: boolean
  verifySuccess?(): string | null
  progress?: RepositoryProgress
}): Promise<SetupStepResult> {
  const {
    step,
    spec,
    spawnProcess,
    emitStatus,
    emitLog,
    cwd,
    env,
    emitFailureStatus = true,
    verifySuccess,
    progress,
  } = opts
  emitStatus({ step, status: 'running' })

  const run = launchedProcess(await currentIdentity('a setup step').launchOptions({ FORCE_COLOR: '0', ...env }), spec.command, spec.args)
  const child = spawnProcess(run.file, run.args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: run.env,
    signal: progress?.signal,
  })

  let settled = false
  const outputTail: string[] = []
  const emitOutputLine = (line: string) => {
    emitLog({ step, line })
    if (!line.trim()) return
    outputTail.push(line)
    if (outputTail.length > 3) outputTail.shift()
  }
  const onProgress = progress && ((line: string) => progress.onOutput(line, true))
  const stdout = createLineBuffer(emitOutputLine, onProgress)
  const stderr = createLineBuffer(emitOutputLine, onProgress)
  child.stdout?.on('data', (chunk) => stdout.write(chunk))
  child.stderr?.on('data', (chunk) => stderr.write(chunk))

  return await new Promise<SetupStepResult>((resolve, reject) => {
    const finish = (failure?: Error | { exitCode: number | null }) => {
      if (settled) return
      settled = true
      stdout.flush()
      stderr.flush()
      let processError: Error | undefined
      if (failure instanceof Error) {
        processError = failure
      } else if (failure) {
        const detail = outputTail.length > 0 ? `:\n${outputTail.join('\n')}` : ''
        processError = new SetupProcessExitError(`Exited with code ${failure.exitCode ?? 'unknown'}${detail}`)
      }
      const status = processError ? 'failed' : 'done'
      const error = processError?.message
      if (status === 'done' || emitFailureStatus) {
        emitStatus(error ? { step, status, error } : { step, status })
      }
      const result: SetupStepResult = { step, status, error }
      if (processError) reject(processError)
      else resolve(result)
    }

    child.once('error', (err) => {
      finish(err instanceof Error ? err : new Error(String(err)))
    })
    child.once('close', (code, signal) => {
      if (signal) {
        finish(new Error('Setup step cancelled.'))
      } else if (code === 0) {
        const verificationError = verifySuccess?.()
        finish(verificationError ? new Error(verificationError) : undefined)
      } else {
        finish({ exitCode: code })
      }
    })
  })
}

function createLineBuffer(onLine: (line: string) => void, onProgress?: (line: string) => void): LineBuffer {
  let buffered = ''
  let emitted = 0
  const clean = (value: string) => value.replace(ANSI_RE, '').trimEnd()
  const emit = (value: string) => {
    const line = clean(value)
    if (!line.trim()) return
    emitted++
    if (emitted > MAX_SETUP_LOG_LINES) return
    onLine(line)
  }
  const ending = onProgress ? /\r\n|\n|\r/g : /\r?\n/g
  return {
    write(chunk) {
      buffered += Buffer.isBuffer(chunk) ? chunk.toString('utf-8') : String(chunk)
      let start = 0
      for (const match of buffered.matchAll(ending)) {
        const part = buffered.slice(start, match.index)
        start = match.index + match[0].length
        if (match[0] === '\r' && onProgress) {
          const line = clean(part)
          if (line.trim()) onProgress(line)
        } else {
          emit(part)
        }
      }
      buffered = buffered.slice(start)
    },
    flush() {
      if (!buffered) return
      emit(buffered)
      buffered = ''
    },
  }
}
