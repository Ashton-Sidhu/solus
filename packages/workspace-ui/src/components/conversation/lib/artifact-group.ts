import type { Message } from '@solus/contracts/types'
import type { ArtifactRevision } from './artifact-revisions'

export function isSavedHtmlArtifact(message: Message): boolean {
  return message.artifact?.kind === 'html' && !!message.workRef?.workId
}

export interface ArtifactGroupTab {
  workId: string
  message: Message
  writes: Message[]
}

export function artifactGroupTabs(messages: Message[]): ArtifactGroupTab[] {
  const tabs: ArtifactGroupTab[] = []
  for (const message of messages) {
    const workId = message.workRef?.workId
    if (!workId) continue
    const tab = tabs.find((entry) => entry.workId === workId)
    if (tab) {
      tab.message = message
      tab.writes.push(message)
    } else tabs.push({ workId, message, writes: [message] })
  }
  return tabs
}

export function lastWrittenWorkId(messages: Message[]): string | undefined {
  return messages.findLast((message) => message.workRef?.workId)?.workRef?.workId
}

export function revisionVersion(revisions: ArtifactRevision[], index: number): number {
  return revisions[index]?.workRef?.contentVersion ?? index + 1
}

export function latestVersion(revisions: ArtifactRevision[]): number {
  return revisionVersion(revisions, revisions.length - 1)
}

export function writeVersion(chain: ArtifactRevision[], message: Message): number | undefined {
  const index = chain.findIndex((revision) => revision.messageId === message.id)
  if (index >= 0) return revisionVersion(chain, index)
  if (message.artifact?.streaming) return chain.length > 0 ? latestVersion(chain) + 1 : undefined
  return message.workRef?.contentVersion
}

export function wasCreatedInTurn(tab: ArtifactGroupTab, chain: ArtifactRevision[] | undefined): boolean {
  const versions = tab.writes.map((message) => message.workRef?.contentVersion).filter((version) => version !== undefined)
  if (versions.length > 0) return versions.includes(1)
  const first = chain?.[0]
  return !!first && tab.writes.some((message) => message.id === first.messageId)
}

export interface ArtifactGroupSummary {
  count: string
  detail: string
}

export function artifactGroupSummary(tabs: ArtifactGroupTab[], isNew: (tab: ArtifactGroupTab) => boolean): ArtifactGroupSummary {
  const created = tabs.filter(isNew).length
  const updated = tabs.length - created
  const parts: string[] = []
  if (updated > 0) parts.push(`${updated} updated`)
  if (created > 0) parts.push(`${created} new`)
  return { count: `${tabs.length} artifacts`, detail: parts.join(' · ') }
}

export function nextTabIndex(current: number, key: string, count: number): number | null {
  if (count === 0) return null
  if (key === 'ArrowRight') return (current + 1) % count
  if (key === 'ArrowLeft') return (current - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}
