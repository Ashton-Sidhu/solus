import type { ChangedFileStat } from '@solus/contracts/git-types'
import type { DigestTurnChanges, SessionChangeSummary, SessionDigest, SessionTree, SessionTreeNode } from '@solus/contracts/session-digest'
import type { AgentId, SessionRecord, SessionRecordStatus } from '@solus/contracts/types'
import type { OverviewChange, OwnedArtifact } from './session-overview'
import { overviewChanges } from './session-overview'
import { timelineWorkMs, type TimelineTurn, type TurnCost } from './turn-timeline'


export function nodeTitle(record: SessionRecord): string {
  return record.customTitle?.trim() || record.title?.trim() || 'Untitled session'
}

export interface TreeTimeline {
  turns: TimelineTurn[]
  toolCallTimes: number[]
}

export function treeTimeline(digest: SessionDigest | null, now: number): TreeTimeline {
  if (!digest) return { turns: [], toolCallTimes: [] }
  const toolCallTimes: number[] = []
  const turns = digest.turns.map((turn): TimelineTurn => {
    for (const [bucketStart, count] of turn.toolCalls) {
      for (let call = 0; call < count; call++) toolCallTimes.push(bucketStart)
    }
    return { id: turn.id, startedAt: turn.startedAt, endedAt: turn.settled ? turn.endedAt : Math.max(turn.endedAt, now), prompt: turn.prompt }
  })
  return { turns, toolCallTimes }
}

export function digestTurnCosts(digest: SessionDigest | null): TurnCost[] {
  return (digest?.turns ?? []).flatMap((turn) =>
    turn.costUsd === undefined ? [] : [{ startedAt: turn.startedAt, endedAt: turn.endedAt, costUsd: turn.costUsd }],
  )
}

export function turnChanges(digest: SessionDigest | null, turnId: string): DigestTurnChanges | null {
  return digest?.turns.find((turn) => turn.id === turnId)?.changes ?? null
}

export function changeRows(summary: SessionChangeSummary | null): OverviewChange[] {
  return overviewChanges(summary?.files ?? [], [])
}

export function mergedFileChanges(lists: readonly (readonly ChangedFileStat[])[]): ChangedFileStat[] {
  const files = new Map<string, ChangedFileStat>()
  for (const list of lists) {
    for (const file of list) {
      const counted = files.get(file.path)
      files.set(file.path, counted
        ? { ...counted, additions: Math.max(counted.additions, file.additions), deletions: Math.max(counted.deletions, file.deletions) }
        : file)
    }
  }
  return [...files.values()]
}

export type AgentScope = 'all' | string

export function scopedNodes(tree: SessionTree, scope: AgentScope): SessionTreeNode[] {
  return scope === 'all' ? tree.nodes : tree.nodes.filter((node) => node.record.sessionId === scope)
}

export interface TreeTotals {
  filesChanged: number
  additions: number
  deletions: number
  complete: boolean
}

export function treeTotals(tree: SessionTree): TreeTotals | null {
  const summaries = tree.nodes.flatMap((node) => (node.digest?.changes ? [node.digest.changes] : []))
  if (summaries.length === 0) return null
  const files = mergedFileChanges(summaries.map((summary) => summary.files))
  return {
    filesChanged: files.length,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
    complete: summaries.every((summary) => summary.files.length >= summary.filesChanged),
  }
}

export interface TreeSessionRow {
  sessionId: string
  title: string
  provider: AgentId
  status: SessionRecordStatus
  isRunning: boolean
  isRemote: boolean
  workedMs: number
  lastReply: string | null
  changes: DigestTurnChanges | null
  artifactCount: number
  descendantCount: number
}

export function childRows(tree: SessionTree, parentSessionId: string, now: number): TreeSessionRow[] {
  return tree.nodes
    .filter((node) => node.record.parentSessionId === parentSessionId)
    .map((node) => sessionRow(tree, node, now))
}

function sessionRow(tree: SessionTree, node: SessionTreeNode, now: number): TreeSessionRow {
  const { record, digest } = node
  const turns = treeTimeline(digest, now).turns
  const changes = digest?.changes
  return {
    sessionId: record.sessionId,
    title: nodeTitle(record),
    provider: record.provider,
    status: record.status,
    isRunning: record.status === 'running' || digest?.turns.at(-1)?.settled === false,
    isRemote: record.runnerHostId !== null,
    workedMs: timelineWorkMs(turns),
    lastReply: digest?.lastReply ?? null,
    changes: changes ? { filesChanged: changes.filesChanged, additions: changes.additions, deletions: changes.deletions } : null,
    artifactCount: node.artifacts.length,
    descendantCount: descendantsOf(tree, record.sessionId).length,
  }
}

export function childRowsIn(tree: SessionTree, parentSessionId: string, now: number, window: { from: number; until: number | null }): TreeSessionRow[] {
  const inWindow = (time: number) => time >= window.from && (window.until === null || time < window.until)
  return tree.nodes
    .filter((node) => node.record.parentSessionId === parentSessionId
      && (inWindow(node.record.createdAt) || !!node.digest?.turns.some((turn) => inWindow(turn.startedAt))))
    .map((node) => sessionRow(tree, node, now))
}

export function descendantsOf(tree: SessionTree, sessionId: string): SessionTreeNode[] {
  const found: SessionTreeNode[] = []
  const seen = new Set([sessionId])
  for (let level = [sessionId]; level.length > 0;) {
    const next = tree.nodes.filter((node) => node.record.parentSessionId !== null && level.includes(node.record.parentSessionId) && !seen.has(node.record.sessionId))
    for (const node of next) seen.add(node.record.sessionId)
    found.push(...next)
    level = next.map((node) => node.record.sessionId)
  }
  return found
}

export function treeOwnedArtifacts(tree: SessionTree, scope: AgentScope = 'all'): OwnedArtifact[] {
  const rootSessionId = tree.nodes[0]?.record.sessionId
  return scopedNodes(tree, scope).flatMap(({ record, artifacts }) => artifacts.map((artifact) => ({
    artifact,
    ownerSessionId: record.sessionId,
    startedSessionTitle: scope !== 'all' || record.sessionId === rootSessionId ? null : nodeTitle(record),
  })))
}
