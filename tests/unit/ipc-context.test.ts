import { describe, expect, test } from 'bun:test'
import { runInputFromContext } from '@solus/server/execution/agents/run-input'
import { IpcContextBuilder, type IpcContextBuilderDeps } from '@solus/workspace-ui/contexts/workspace/ipc-context'
import type { RunConfig, StatusBarCtx } from '@solus/contracts/types'
import { draftPluginCommandScope } from '@solus/workspace-ui/components/session-draft/lib/plugin-command-scope'
import { checkoutGit, folderLocation, newChatLocation } from '@solus/workspace-ui/contexts/workspace/run-location'
import { NEW_CHAT_DIRECTORY } from '@solus/contracts/chat'

function statusBar(
  model: string,
  reasoningEffort: StatusBarCtx['reasoningEffort'],
  fastMode = false,
): StatusBarCtx {
  return {
    workingDirectory: '/repo',
    activeAgent: 'codex',
    permissionMode: 'full-access',
    model,
    reasoningEffort,
    defaultReasoningEffort: 'high',
    reasoningLevels: ['low', 'medium', 'high'],
    supportsFastMode: false,
    fastMode,
    contextWindows: [200_000],
  }
}

describe('IPC context', () => {
  test('outbound prompts use current checkout identity and honor removal', () => {
    const git = { repoRoot: '/repo', worktreePath: '/repo/tree', branch: 'temporary', targetBranch: 'main' }
    const run = {
      location: folderLocation({ serverId: 'host', path: '/repo/tree' }, { git }),
      permissionMode: 'full-access', provider: 'codex',
      modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
    }
    const current = { ...git, branch: 'renamed' }
    const deps = {
      sessionFor: () => undefined, runFor: () => run, hasDraft: () => false,
      defaultRunConfig: () => run,
      checkoutForRun: () => current,
    } as unknown as IpcContextBuilderDeps
    const builder = new IpcContextBuilder(deps)
    expect(builder.sessionCtx('draft').gitContext?.branch).toBe('renamed')
    deps.checkoutForRun = () => null
    expect(builder.sessionCtx('draft').gitContext).toBeNull()
    expect(checkoutGit(run)?.branch).toBe('temporary')
  })

  test('marks a cross-host run as dispatched in SessionCtx', () => {
    const run = {
      location: folderLocation(
        { serverId: 'execution-host', path: '/remote/repo' },
        { newWorktree: { baseBranch: 'main' }, project: { serverId: 'project-host', path: '/repo' } },
      ),
      modelConfig: { modelId: 'model', reasoningEffort: 'high', contextWindow: null, fastMode: false },
      permissionMode: 'supervised',
      provider: 'codex',
    }
    const deps = {
      sessionFor: () => undefined,
      runFor: () => run,
      hasDraft: () => false,
      defaultRunConfig: () => ({
        location: folderLocation({ serverId: 'host', path: '/repo' }), permissionMode: 'full-access', provider: null,
        modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
      }),
      statusBar: { ctx: statusBar('model', 'high'), ctxFor: () => statusBar('model', 'high') },
    } as unknown as IpcContextBuilderDeps

    expect(new IpcContextBuilder(deps).sessionCtx('draft').origin).toBe('dispatch')
  })

  test('a session in a task folder names its project from data, because its path does not', () => {
    // WHY: `<data>/solus-task-folders/<name>/…` has no repository in its path. A context that took the project from
    // the path sent the task folder as the project, so the host read no project config and filed nothing under it.
    const taskFolder = '/data/solus-task-folders/fix-login-0a1b2c3d'
    const model = { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false }
    const builderFor = (location: RunConfig['location'], sessionFolders: unknown[] = []) => {
      const run = { location, permissionMode: 'full-access', provider: 'codex', modelConfig: model }
      return new IpcContextBuilder({
        sessionFor: () => ({ id: 's1', agentSessionId: 'thread', status: 'idle', readOnlyReason: null, sessionFolders }),
        runFor: () => run, hasDraft: () => false, defaultRunConfig: () => run,
        statusBar: { ctx: statusBar('model', 'high'), ctxFor: () => statusBar('model', 'high'), ctxForRun: () => statusBar('model', 'high') },
      } as unknown as IpcContextBuilderDeps)
    }

    // The checkout of a worktree names its repository.
    const worktree = { repoRoot: '/work/shop/api', worktreePath: `${taskFolder}/api`, branch: 'solus/fix-login', targetBranch: 'main' }
    const live = builderFor(folderLocation({ serverId: 'host', path: '/work/shop/api' }, { git: worktree }))
    expect(live.sessionCtx('tab')).toMatchObject({ workingDirectory: '/work/shop/api', projectPath: '/work/shop/api' })
    expect(live.forDirectory('tab', `${taskFolder}/api`).session.projectPath).toBe('/work/shop/api')

    // A run that was pointed at the task folder itself: the checkout, else the project home of the run.
    const pointed = builderFor(folderLocation({ serverId: 'host', path: `${taskFolder}/api` }, { git: worktree }))
    expect(pointed.sessionCtx('tab').projectPath).toBe('/work/shop/api')
    const plain = builderFor(folderLocation({ serverId: 'host', path: taskFolder }, { project: { serverId: 'host', path: '/work/shop' } }))
    expect(plain.sessionCtx('tab').projectPath).toBe('/work/shop')
    expect(plain.forDirectory('tab', taskFolder).session.projectPath).toBe('/work/shop')

    // A session folder is the worktree of its repository.
    const folders = [{ path: `${taskFolder}/web`, name: 'web', state: 'git', repositoryPath: '/work/shop/web', source: 'codebase', granted: true }]
    const withFolders = builderFor(folderLocation({ serverId: 'host', path: '/work/shop' }), folders)
    expect(withFolders.forDirectory('tab', `${taskFolder}/web`).session.projectPath).toBe('/work/shop/web')
    // A caller that has the checkout of a directory gives it: the checkout names the repository.
    const elsewhere = { repoRoot: '/work/libs/ui', worktreePath: `${taskFolder}/libs/ui`, branch: 'solus/fix-login', targetBranch: 'main' }
    expect(withFolders.forEnvironment('tab', elsewhere.worktreePath, elsewhere).session.projectPath).toBe('/work/libs/ui')
    // A worktree inside its repository still names it by its path.
    expect(withFolders.forDirectory('tab', '/work/shop/api/.git/solus/worktrees/fix').session.projectPath).toBe('/work/shop/api')
  })

  test("a split tab runs with its own status bar's model and reasoning", () => {
    const primaryStatus = statusBar('primary-model', 'high')
    const splitStatus = statusBar('split-model', 'low', true)
    const deps = {
      tabs: () => ({}),
      sessionFor: () => undefined,
      runFor: () => undefined,
      hasDraft: () => false,
      defaultRunConfig: () => ({
        location: folderLocation({ serverId: 'host', path: '/repo' }), permissionMode: 'full-access', provider: null,
        modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
      }),
      statusBar: {
        ctx: primaryStatus,
        ctxFor: (tabId: string) => tabId === 'split-tab' ? splitStatus : primaryStatus,
      },
    } as unknown as IpcContextBuilderDeps

    const runInput = runInputFromContext(new IpcContextBuilder(deps).forTab('split-tab'), {})

    expect(runInput.model).toBe('split-model')
    expect(runInput.reasoningEffort).toBe('low')
    expect(runInput.fastMode).toBe(true)
  })

  // A draft composes for a conversation the host has never heard of, so it has
  // to name itself: host-side per-conversation storage (an attachment upload)
  // has no other bucket to file under before the session starts.
  test('a draft names itself when there is no session yet', () => {
    const deps = {
      sessionFor: () => undefined,
      runFor: () => undefined,
      hasDraft: (sourceId: string) => sourceId === 'draft-1',
      defaultRunConfig: () => ({
        location: folderLocation({ serverId: 'host', path: '/repo' }), permissionMode: 'full-access', provider: null,
        modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
      }),
      statusBar: { ctx: statusBar('model', 'high'), ctxFor: () => statusBar('model', 'high') },
    } as unknown as IpcContextBuilderDeps
    const builder = new IpcContextBuilder(deps)

    expect(builder.sessionCtx('draft-1').draftId).toBe('draft-1')
    // A tab that simply has no session yet is not a draft and mints no bucket.
    expect(builder.sessionCtx('tab-1').draftId).toBeUndefined()
  })

  // WHY: the host names a new chat's folder from its first prompt
  // (docs/plans/new-chat-location.md). The client model has no path for it, so
  // the context is the one place that writes the placeholder the host expects.
  test('a new chat sends the placeholder its host resolves, and its environment is the run', () => {
    const run = {
      location: newChatLocation('host'), permissionMode: 'full-access', provider: null,
      modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
    }
    const deps = {
      sessionFor: () => undefined, runFor: () => run, hasDraft: () => true, defaultRunConfig: () => run,
      statusBar: { ctx: statusBar('model', 'high'), ctxFor: () => statusBar('model', 'high'), ctxForRun: () => statusBar('model', 'high') },
    } as unknown as IpcContextBuilderDeps
    const builder = new IpcContextBuilder(deps)

    expect(builder.sessionCtx('draft-1').workingDirectory).toBe(NEW_CHAT_DIRECTORY)
    expect(builder.forEnvironment('draft-1', null, null).session.workingDirectory).toBe(NEW_CHAT_DIRECTORY)
  })

  test('an environment context carries its checkout without a tab', () => {
    const checkout = {
      repoRoot: '/repo',
      worktreePath: '/repo/.git/solus/worktrees/feature',
      branch: 'feature',
      targetBranch: 'main',
    }
    const deps = {
      tabs: () => ({}),
      sessionFor: () => undefined,
      runFor: () => undefined,
      defaultRunConfig: () => ({
        location: folderLocation({ serverId: 'host', path: '/repo' }), permissionMode: 'full-access', provider: null,
        modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
      }),
      statusBar: { ctx: statusBar('model', 'high'), ctxFor: () => statusBar('model', 'high') },
    } as unknown as IpcContextBuilderDeps

    const ctx = new IpcContextBuilder(deps).forEnvironment('', checkout.worktreePath, checkout)

    // No session behind it, so the host is told to register nothing.
    expect(ctx.session.sessionId).toBe('')
    expect(ctx.session.workingDirectory).toBe(checkout.worktreePath)
    expect(ctx.session.gitContext).toEqual(checkout)
  })

  // WHY: Insights reads a turn's change for a session that may have no tab.
  // Any thread or checkout in the context would be the default run's — another
  // session's — and the host would read that session's change as this turn's.
  test('a session-record context names the session and nothing that could be another session’s', () => {
    const deps = {
      sessionFor: () => undefined,
      runFor: () => undefined,
      hasDraft: () => false,
      defaultRunConfig: () => ({
        location: folderLocation(
          { serverId: 'host', path: '/elsewhere' },
          { git: { repoRoot: '/elsewhere', branch: 'other', targetBranch: 'main' } },
        ),
        permissionMode: 'full-access', provider: null,
        modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
      }),
      statusBar: { ctx: statusBar('model', 'high'), ctxFor: () => statusBar('model', 'high') },
    } as unknown as IpcContextBuilderDeps

    const ctx = new IpcContextBuilder(deps).forSessionRecord('session-1')

    expect(ctx.session).toMatchObject({
      sessionId: 'session-1',
      agentSessionId: null,
      workingDirectory: '',
      projectPath: '',
      gitContext: null,
    })
  })

  // WHY: the host runs a command lookup on the provider the context names, with
  // the status bar's model. A Claude draft opened while a Codex session was on
  // screen asked Claude for its commands as `gpt-6-astra`, and the draft's menu
  // lost the commands only a Claude model has.
  test("a draft's command lookup uses the draft's model, not the active session's", () => {
    const claudeDraft = {
      location: folderLocation({ serverId: 'host', path: '/repo' }), permissionMode: 'full-access',
      provider: 'claude-code',
      modelConfig: { modelId: 'claude-opus-5-5', reasoningEffort: 'medium', contextWindow: null, fastMode: false },
    } as unknown as RunConfig
    const activeCodexStatus = statusBar('gpt-6-astra', 'low')
    const deps = {
      sessionFor: () => undefined,
      runFor: (sourceId: string) => sourceId === 'draft-1' ? claudeDraft : undefined,
      hasDraft: (sourceId: string) => sourceId === 'draft-1',
      defaultRunConfig: () => claudeDraft,
      statusBar: {
        ctx: activeCodexStatus,
        ctxFor: () => activeCodexStatus,
        ctxForRun: (run: RunConfig) => ({ ...statusBar(run.modelConfig.modelId ?? '', 'medium'), activeAgent: run.provider }),
      },
    } as unknown as IpcContextBuilderDeps
    const builder = new IpcContextBuilder(deps)

    const scope = draftPluginCommandScope(claudeDraft, 'codex', 'draft-1', (cwd, checkout, sourceId) =>
      builder.forEnvironment(sourceId, cwd, checkout))

    expect(scope.context.session.provider).toBe('claude-code')
    expect(scope.context.statusBar.model).toBe('claude-opus-5-5')
    // A context with no run of its own still reads the surface on screen.
    expect(builder.forDirectory('', '/repo').statusBar.model).toBe('gpt-6-astra')
  })
})
