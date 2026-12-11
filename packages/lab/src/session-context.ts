import type { IpcContext, SessionCtx } from '@solus/contracts/types'

export function sessionContext(cwd: string, session: Partial<SessionCtx>): IpcContext {
  return {
    session: {
      sessionId: '',
      provider: 'claude-code',
      agentSessionId: null,
      status: 'idle',
      workingDirectory: cwd,
      projectPath: cwd,
      projectId: null,
      preferredModel: null,
      reasoningEffort: 'medium',
      contextWindow: null,
      fastMode: false,
      permissionMode: 'full-access',
      gitContext: null,
      worktreeBaseBranch: null,
      worktreeRepositories: null,
      readOnlyReason: null,
      ...session,
    },
    statusBar: {
      workingDirectory: cwd,
      activeAgent: 'claude-code',
      permissionMode: 'full-access',
      model: 'mock-model',
      reasoningEffort: 'medium',
      defaultReasoningEffort: 'medium',
      reasoningLevels: ['medium'],
      supportsFastMode: false,
      fastMode: false,
      contextWindows: [],
    },
  }
}
