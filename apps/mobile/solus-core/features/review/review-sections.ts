import { keepEqual } from '@solus/client-core/keep-equal'
import type { SessionChangeSummary } from '@solus/contracts/session-digest'
import type { IpcContext } from '@solus/contracts/types'
import { HostQuery } from '../../lib/host-query'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import {
  combinedReviewPatch,
  joinTurnsByTrace,
  REVIEW_ROOT_REPOSITORY,
  type ReviewDiffRead,
  type ReviewSectionPatch,
  type ReviewSectionScope,
  type ReviewTurn,
} from './lib/review-patches'

export type ReviewSectionKind = 'branch-range' | 'working-tree' | 'session' | 'turn'

export interface ReviewSection {
  readonly id: string
  readonly kind: ReviewSectionKind
  readonly turnNumber: number | null
  readonly subtitle: string | null
  readonly scope: ReviewSectionScope
}

export interface ReviewTurnsInput {
  sessionId: string
  repositories: { key: string; repositoryPath?: string }[]
}

export interface ReviewDiffInput {
  sessionId: string
  reads: ReviewDiffRead[]
}

export type ReviewFileList = 'expanded' | 'viewed'

export interface ReviewSectionsDeps {
  connectionFor(hostId: string): HostConnection | null
  connectionChanges: Pick<Listeners, 'subscribe'>
  scope(): string
  resumed?: Pick<Listeners, 'subscribe'>
  sessionContext(hostId: string, sessionId: string): IpcContext | null
}

interface SheetState {
  selectedSectionId: string | null
  files: Map<string, readonly string[] | undefined>
}

const GIT_SECTIONS: readonly ReviewSection[] = [
  { id: 'git:branch-range', kind: 'branch-range', turnNumber: null, subtitle: null, scope: { kind: 'branch' } },
  { id: 'git:working-tree', kind: 'working-tree', turnNumber: null, subtitle: null, scope: { kind: 'working-tree' } },
  { id: 'session', kind: 'session', turnNumber: null, subtitle: null, scope: { kind: 'session' } },
]

export function reviewSectionsOf(turns: readonly ReviewTurn[], repositoryCount: number): ReviewSection[] {
  return [
    ...GIT_SECTIONS,
    ...turns.map((turn, position): ReviewSection => {
      const ownIndex = turn.indexes[REVIEW_ROOT_REPOSITORY]
      return {
        id: ownIndex === undefined ? `turn:${turn.id}` : `turn:${ownIndex + 1}`,
        kind: 'turn',
        turnNumber: repositoryCount === 0 && ownIndex !== undefined ? ownIndex + 1 : turns.length - position,
        subtitle: turn.userMessagePreview || null,
        scope: { kind: 'turn', indexes: turn.indexes },
      }
    }),
  ]
}

export function selectedReviewSection(sections: readonly ReviewSection[], storedSectionId: string | null): ReviewSection {
  return sections.find((section) => section.id === storedSectionId)
    ?? sections.find((section) => section.id === 'git:branch-range')
    ?? sections[0]!
}

const UNAVAILABLE: ReviewSectionPatch = { diff: null, groups: undefined }

function samePatch(next: ReviewSectionPatch, held: ReviewSectionPatch): ReviewSectionPatch {
  return next.diff === held.diff && JSON.stringify(next.groups) === JSON.stringify(held.groups) ? held : next
}

export class ReviewSections {
  readonly changes = new Listeners()
  readonly summaries: HostQuery<{ sessionId: string }, SessionChangeSummary | null>
  readonly turns: HostQuery<ReviewTurnsInput, ReviewTurn[]>
  readonly diffs: HostQuery<ReviewDiffInput, ReviewSectionPatch>
  private readonly sheets = new Map<string, SheetState>()

  constructor(private readonly deps: ReviewSectionsDeps) {
    const host = {
      connectionFor: deps.connectionFor,
      connectionChanges: deps.connectionChanges,
      scope: deps.scope,
      resumed: deps.resumed,
      staleTimeMs: 0,
    }
    const contextOf = (connection: HostConnection, sessionId: string): IpcContext => {
      const context = deps.sessionContext(connection.hostId, sessionId)
      if (!context) throw new Error('Open the session to review its changes.')
      return context
    }
    this.summaries = new HostQuery({
      ...host,
      retain: keepEqual,
      read: async (connection, input) => (await connection.api.sessionTree(input.sessionId)).nodes
        .find((node) => node.record.sessionId === input.sessionId)?.digest?.changes ?? null,
      follow: (connection, changed) => connection.events.subscribe('session.turnSnapshotsChanged', ({ sessionId }) => changed((input) => input.sessionId === sessionId)),
    })
    this.turns = new HostQuery({
      ...host,
      read: async (connection, input) => {
        const context = contextOf(connection, input.sessionId)
        if (input.repositories.length === 0) {
          return joinTurnsByTrace([{ key: REVIEW_ROOT_REPOSITORY, snapshots: await connection.api.listTurnSnapshots(context) }])
        }
        return joinTurnsByTrace(await Promise.all(input.repositories.map(async (repository) => ({
          key: repository.key,
          snapshots: await connection.api.listTurnSnapshots(context, repository.repositoryPath).catch(() => []),
        }))))
      },
      follow: (connection, changed) => connection.events.subscribe('session.turnSnapshotsChanged', ({ sessionId }) => changed((input) => input.sessionId === sessionId)),
    })
    this.diffs = new HostQuery({
      ...host,
      retain: samePatch,
      read: async (connection, input) => {
        const context = contextOf(connection, input.sessionId)
        if (input.reads.length === 1) {
          const read = input.reads[0]!
          const patch = (await connection.api.diff(context, read.request))?.patch ?? null
          return patch === null ? UNAVAILABLE : combinedReviewPatch([{ ...read, patch }])
        }
        const answers = await Promise.all(input.reads.map(async (read) => ({
          ...read,
          patch: (await connection.api.diff(context, read.request).catch(() => null))?.patch ?? null,
        })))
        return answers.length > 0 && answers.every((answer) => answer.patch === null) ? UNAVAILABLE : combinedReviewPatch(answers)
      },
      follow: (connection, changed) => connection.events.subscribe('git.checkoutChanged', () => changed()),
    })
  }

  selectedSectionId = (hostId: string, sessionId: string): string | null =>
    this.sheets.get(JSON.stringify([hostId, sessionId]))?.selectedSectionId ?? null

  fileIds = (hostId: string, sessionId: string, sectionId: string, list: ReviewFileList): readonly string[] | undefined =>
    this.sheets.get(JSON.stringify([hostId, sessionId]))?.files.get(JSON.stringify([list, sectionId]))

  selectSection(hostId: string, sessionId: string, sectionId: string | null): void {
    const sheet = this.sheetOf(hostId, sessionId)
    if (sheet.selectedSectionId === sectionId) return
    sheet.selectedSectionId = sectionId
    this.changes.notify()
  }

  updateFileIds(
    hostId: string,
    sessionId: string,
    sectionId: string,
    list: ReviewFileList,
    update: (current: readonly string[] | undefined) => readonly string[] | undefined,
  ): void {
    const sheet = this.sheetOf(hostId, sessionId)
    const key = JSON.stringify([list, sectionId])
    const current = sheet.files.get(key)
    const next = update(current)
    if (next === current) return
    sheet.files.set(key, next)
    this.changes.notify()
  }

  forgetHost(hostId: string): void {
    this.summaries.forgetHost(hostId)
    this.turns.forgetHost(hostId)
    this.diffs.forgetHost(hostId)
    let forgot = false
    for (const key of Array.from(this.sheets.keys())) {
      if (JSON.parse(key)[0] !== hostId) continue
      this.sheets.delete(key)
      forgot = true
    }
    if (forgot) this.changes.notify()
  }

  forgetScope(): void {
    this.summaries.forgetScope()
    this.turns.forgetScope()
    this.diffs.forgetScope()
    if (this.sheets.size === 0) return
    this.sheets.clear()
    this.changes.notify()
  }

  private sheetOf(hostId: string, sessionId: string): SheetState {
    const key = JSON.stringify([hostId, sessionId])
    let sheet = this.sheets.get(key)
    if (!sheet) {
      sheet = { selectedSectionId: null, files: new Map() }
      this.sheets.set(key, sheet)
    }
    return sheet
  }
}
