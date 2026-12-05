import type { ProcessFacts } from './processes'

type StopWatcher = (commandId: string) => (() => void) | undefined
const watchers = new Set<StopWatcher>()

export function watchCommandStops(watcher: StopWatcher): () => void {
  watchers.add(watcher)
  return () => { watchers.delete(watcher) }
}

export function notifyCommandStop(members: readonly ProcessFacts[], table: Map<number, ProcessFacts>): () => void {
  const leader = members.find((member) => member.pid === member.groupId)
  const parent = leader ? table.get(leader.parentPid) : undefined
  if (!leader?.commandId || !leader.tagsRead || !parent?.tagsRead || parent.commandId === leader.commandId) return () => {}
  const rollbacks: (() => void)[] = []
  for (const watcher of watchers) {
    const rollback = watcher(leader.commandId)
    if (rollback) rollbacks.push(rollback)
  }
  return () => { for (const rollback of rollbacks) rollback() }
}
