import type { GitCheckout, IpcContext, PrReviewContext, RunConfig, Session, SessionCtx, StatusBarCtx } from '@solus/contracts/types'
import { worktreeProjectRoot } from '@solus/contracts/types'
import { isTaskFolderPath } from '@solus/contracts/codebases'
import { sameHostPath } from '@solus/contracts/host-path'
import type { StatusBarContext } from '../app/status-bar.context.svelte'
import { checkoutGit, codebaseOf, runDirectoryName, isDispatch, pendingClone, projectHome, refusesCodebase, workingPlace, worktreeBaseBranch, worktreeRepositories } from './run-location'
import { dispatchRepository } from '../../components/servers/run-on'

export interface IpcContextBuilderDeps {
  sessionFor(tabId: string): Session | undefined
  runFor(sourceId: string): RunConfig | undefined
  hasDraft(sourceId: string): boolean
  defaultRunConfig(): RunConfig
  checkoutForRun?(run: RunConfig): GitCheckout | null
  activeOrganizationId?(): string | null
  statusBar: StatusBarContext
}

export class IpcContextBuilder {
  constructor(private deps: IpcContextBuilderDeps) {}

  forTab(tabId: string): IpcContext {
    return {
      session: this.sessionCtx(tabId),
      statusBar: this.deps.statusBar.ctxFor(tabId),
    }
  }

  forDirectory(tabId: string, workingDirectory: string, checkout?: GitCheckout | null): IpcContext {
    const base = this.sessionCtx(tabId)
    const projectPath = isTaskFolderPath(workingDirectory) && checkout?.repoRoot
      ? checkout.repoRoot
      : this.projectPathOfDirectory(tabId, workingDirectory, base)
    return {
      session: { ...base, workingDirectory, projectPath },
      statusBar: this.statusBarOf(tabId),
    }
  }

  private projectPathOfDirectory(sourceId: string, directory: string, base: SessionCtx): string {
    if (!isTaskFolderPath(directory)) return worktreeProjectRoot(directory)
    const run = this.deps.runFor(sourceId)
    const working = workingPlace(run)
    if (working && sameHostPath(working.path, directory)) return base.projectPath
    const folder = this.deps.sessionFor(sourceId)?.sessionFolders.find((each) => sameHostPath(each.path, directory))
    return folder?.repositoryPath ?? directory
  }

  private statusBarOf(sourceId: string): StatusBarCtx {
    const run = this.deps.runFor(sourceId)
    return run ? this.deps.statusBar.ctxForRun(run) : this.deps.statusBar.ctx
  }

  forEnvironment(tabId: string, workingDirectory: string | null, gitContext: GitCheckout | null): IpcContext {
    const context = workingDirectory === null ? this.forTab(tabId) : this.forDirectory(tabId, workingDirectory, gitContext)
    context.session.gitContext = gitContext ? { ...gitContext } : null
    return context
  }

  forSessionRecord(sessionId: string): IpcContext {
    const base = this.sessionCtx('')
    return {
      session: {
        ...base,
        sessionId,
        agentSessionId: null,
        handoffFrom: undefined,
        workingDirectory: '',
        projectPath: '',
        codebaseId: null,
        gitContext: null,
        worktreeRepositories: null,
      },
      statusBar: this.deps.statusBar.ctx,
    }
  }

  private windowOrganizationId(): string | undefined {
    return this.deps.activeOrganizationId?.() ?? undefined
  }

  sessionCtx(sourceId: string): SessionCtx {
    const session = this.deps.sessionFor(sourceId)
    const ownRun = this.deps.runFor(sourceId)
    const run = ownRun ?? this.deps.defaultRunConfig()
    const { modelConfig } = run
    const workingDirectory = runDirectoryName(run)
    const gitContext = this.deps.checkoutForRun ? this.deps.checkoutForRun(run) : checkoutGit(run)
    const sessionExtras = session
      ? {
          forked: session.forked ?? false,
          forkExcludeLatestTurn: session.forkExcludeLatestTurn,
          prReview: session.prReview ? (JSON.parse(JSON.stringify(session.prReview)) as PrReviewContext) : null,
        }
      : {}

    const context: SessionCtx = {
      sessionId: session?.id ?? '',
      provider: ownRun?.provider ?? null,
      agentSessionId: session ? session.agentSessionId : null,
      handoffFrom: session?.handoffFrom,
      status: session ? session.status : 'idle',
      workingDirectory,
      projectPath: projectPathOf(run, workingDirectory, gitContext),
      ...codebaseFieldsOf(run),
      preferredModel: modelConfig.modelId,
      reasoningEffort: modelConfig.reasoningEffort,
      contextWindow: modelConfig.contextWindow,
      fastMode: modelConfig.fastMode,
      permissionMode: run.permissionMode,
      gitContext: gitContext ? { ...gitContext } : null,
      worktreeBaseBranch: worktreeBaseBranch(run),
      worktreeRepositories: worktreeRepositories(run),
      readOnlyReason: session ? session.readOnlyReason : null,
      title: session?.title ?? null,
      organizationId: this.windowOrganizationId(),
      ...sessionExtras,
    }
    if (ownRun && isDispatch(ownRun)) context.origin = 'dispatch'
    const clone = pendingClone(ownRun)
    const repository = clone && dispatchRepository(clone)
    if (repository) {
      context.repository = repository
      context.worktreeBaseBranch = null
    }
    if (!session && sourceId && this.deps.hasDraft(sourceId)) context.draftId = sourceId
    return context
  }
}


function codebaseFieldsOf(run: RunConfig): Pick<SessionCtx, 'codebaseId' | 'noCodebase'> {
  return refusesCodebase(run) ? { codebaseId: null, noCodebase: true } : { codebaseId: codebaseOf(run) }
}

function projectPathOf(run: RunConfig, workingDirectory: string, gitContext: GitCheckout | null): string {
  if (!isTaskFolderPath(workingDirectory)) return worktreeProjectRoot(workingDirectory)
  return gitContext?.repoRoot ?? (isDispatch(run) ? workingDirectory : projectHome(run)?.path ?? workingDirectory)
}
