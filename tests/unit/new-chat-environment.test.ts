import { afterEach, expect, test } from 'bun:test'
import type { RunConfig } from '@solus/contracts/types'
import { runningServerFolderPaths } from '@solus/client-core/running-servers'
import { folderLocation, newChatLocation } from '@solus/workspace-ui/contexts/workspace/run-location'
import type { SessionEnvironmentWorkspace } from '@solus/workspace-ui/contexts/git/session-environment.store.svelte'

const previousState = (globalThis as unknown as { $state?: unknown }).$state

afterEach(() => {
  if (previousState === undefined) delete (globalThis as unknown as { $state?: unknown }).$state
  else (globalThis as unknown as { $state: unknown }).$state = previousState
})

function run(location: RunConfig['location']): RunConfig {
  return {
    location,
    modelConfig: { modelId: null, reasoningEffort: 'high', contextWindow: null, fastMode: false },
    permissionMode: 'full-access',
    provider: null,
    sessionSkills: [],
  }
}

// docs/plans/new-chat-location.md: the project panel watched the running servers
// of the new chat's placeholder path, and the host rejected the watch
// (`rpc_handler_error` "A new chat has no folder until its session starts").
test('a new chat has no folder in its environment, so the panel watches no running servers', async () => {
  ;(globalThis as unknown as { $state: unknown }).$state = Object.assign(<T>(value: T) => value, { snapshot: <T>(value: T) => value })
  const { SessionEnvironmentStore } = await import('@solus/workspace-ui/contexts/git/session-environment.store.svelte')
  const store = new SessionEnvironmentStore()
  const project = run(folderLocation({ serverId: 'local', path: '/repo' }))
  store.bindWorkspace({ defaultRunConfig: project } as unknown as SessionEnvironmentWorkspace)

  const chat = store.environmentFor(run(newChatLocation('local')))
  expect(chat.cwd).toBeNull()
  expect(chat.status).toBeNull()
  expect(runningServerFolderPaths(chat.cwd)).toEqual([])

  expect(runningServerFolderPaths(store.environmentFor(project).cwd)).toEqual(['/repo'])
})
