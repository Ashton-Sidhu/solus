import type { PluginCommandsResult } from '@solus/contracts/types'
import { getSettingsContext, getWorkspaceContext } from '../../../contexts'
import type { SessionDraft } from '../../../contexts/workspace/session-draft.svelte'
import { draftPluginCommandIdentity, draftPluginCommandScope } from './plugin-command-scope'

const NO_COMMANDS: PluginCommandsResult = { global: [], project: [] }

export function useDraftPreflight(getDraft: () => SessionDraft | null | undefined) {
  const session = getWorkspaceContext()
  const theme = getSettingsContext()

  const identityOf = (draft: SessionDraft) =>
    `${session.lifecycle.pluginCommandsRevision}\0${draftPluginCommandIdentity(draft.run, theme.activeAgent)}`

  const commandIdentity = $derived.by(() => {
    const current = getDraft()
    return current ? identityOf(current) : null
  })
  let loadedCommands = $state<{ identity: string; commands: PluginCommandsResult } | null>(null)
  let requestedIdentity: string | null = null

  function readPluginCommands(identity: string): void {
    const current = getDraft()
    if (!current || identityOf(current) !== identity) return
    const scope = draftPluginCommandScope(
      current.run,
      theme.activeAgent,
      current.id,
      (workingDirectory, gitContext, sourceId) => session.ctxForEnvironment(workingDirectory, gitContext, sourceId),
    )
    void session
      .apiForRun(current.run)
      .getPluginCommands(scope.workingDirectory, scope.context)
      .then((commands) => {
        if (requestedIdentity === identity) loadedCommands = { identity, commands }
      })
      .catch((error) => {
        if (requestedIdentity === identity) console.error('getPluginCommands failed', error)
      })
  }

  const pluginCommands = $derived.by(() => {
    const identity = commandIdentity
    if (!identity) return NO_COMMANDS
    if (loadedCommands?.identity === identity) return loadedCommands.commands
    if (requestedIdentity !== identity) {
      requestedIdentity = identity
      queueMicrotask(() => readPluginCommands(identity))
    }
    return NO_COMMANDS
  })

  return {
    get pluginCommands() {
      return pluginCommands
    },
  }
}
