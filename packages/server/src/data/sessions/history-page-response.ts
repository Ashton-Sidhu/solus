import { projectConversationTurns, selectWork } from './conversation-turns'
import type { Activity } from '@solus/contracts/activity'
import type { ExchangeProgress } from '@solus/contracts/types'
import type { ProviderHistoryPage, SessionHistoryPage, SessionHistoryPageRequest, SessionTurnDiffRef, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { mergePageActivity } from '../activity/activity'
import { artifactLayoutStore } from '../works/artifact-layout'
import { HistoryPageManifests, resumeHistoryPage } from './history-blocks'
import { projectPromptFiles, withExchangeProgress, withTurnItemBodies } from './result-projection'
import { deferSavedArtifactHtml, deferSessionToolInputs } from './session-tool-inputs'
import { withReplyImageSizes } from './reply-image-sizes'

const HTML_FENCE_REGEX = /(?:`{3,}|~{3,})[ \t]*html\b/i

export type HistoryPagePrepareOptions = Pick<
  SessionHistoryPageRequest,
  'sessionId' | 'deferArtifactHtml' | 'deferArtifactUpdates' | 'replyLayout' | 'promptFiles' | 'turnItems' | 'knownHistoryBlocks' | 'compactTurns' | 'before' | 'workKeys' | 'turnLimit' | 'find' | 'throughEntryId'
>

export interface HistoryPagePrepareTimings {
  blockCheckMs: number
  promptImagesMs: number
  projectionMs: number
  activityMergeMs: number
  preparationMs: number
}

export interface PreparedHistoryPage {
  result: SessionHistoryPage
  fromManifest: boolean
  timings: HistoryPagePrepareTimings
}

function hasHtmlRenderFence(messages: readonly { role: string; content: string }[]): boolean {
  return messages.some((row) => row.role === 'assistant'
    && (row.content.includes('html') || row.content.includes('HTML'))
    && HTML_FENCE_REGEX.test(row.content))
}

function manifestNamespace(providerKey: string, request: HistoryPagePrepareOptions, readsLocalImages: boolean): string {
  return providerKey
    + (request.deferArtifactUpdates ? ':updates' : '')
    + (request.replyLayout ? ':layout' : '')
    + (readsLocalImages ? ':images' : '')
    + (request.promptFiles ? ':files' : '')
    + (request.turnItems ? ':items' : '')
    + (request.compactTurns ? JSON.stringify(['turns', request.turnLimit, request.before]) : '')
}

export async function prepareHistoryPageResponse(input: {
  manifests: HistoryPageManifests
  providerKey: string
  request: HistoryPagePrepareOptions
  cursorAt: number
  source: ProviderHistoryPage & { messages: WireSessionLoadMessage[]; turnDiffs?: SessionTurnDiffRef[] }
  activity: Activity[]
  projectSource?: (source: ProviderHistoryPage, timings: { promptImagesMs: number; projectionMs: number }) => ProviderHistoryPage & { messages: WireSessionLoadMessage[] }
  exchangeProgress?: (exchangeId: string) => ExchangeProgress | undefined
  localImages?: { projectPath?: string }
}): Promise<PreparedHistoryPage> {
  const { manifests, providerKey, request, cursorAt, source, activity, projectSource, exchangeProgress, localImages } = input
  const readsLocalImages = !!request.replyLayout && !!localImages
  const startedAt = performance.now()
  const layoutRevision = artifactLayoutStore.layoutRevision
  const compact = request.compactTurns && !request.find && !request.throughEntryId
  const known = request.knownHistoryBlocks ?? (compact ? [] : undefined)
  const key = known
    ? manifests.sourceKey(manifestNamespace(providerKey, request, readsLocalImages), request.sessionId, !!request.deferArtifactHtml, cursorAt, source, activity)
    : null
  if (key && known) {
    const resumed = manifests.resume(key, known, layoutRevision, request.workKeys)
    if (resumed) {
      return {
        result: resumed,
        fromManifest: true,
        timings: {
          blockCheckMs: performance.now() - startedAt,
          promptImagesMs: 0,
          projectionMs: 0,
          activityMergeMs: 0,
          preparationMs: 0,
        },
      }
    }
  }
  const blocksCheckedAt = performance.now()
  const projectionTimings = { promptImagesMs: 0, projectionMs: 0 }
  const projected = projectSource ? projectSource(source, projectionTimings) : source
  const projectedAt = performance.now()
  const { messages, before } = mergePageActivity(projected, activity, cursorAt)
  const activityMergedAt = performance.now()
  const current = exchangeProgress ? withExchangeProgress(messages, exchangeProgress) : messages
  const full: SessionHistoryPage = {
    messages: deferSessionToolInputs(request.deferArtifactHtml ? deferSavedArtifactHtml(current, request.deferArtifactUpdates) : current),
    before,
    ...(source.turnDiffs !== undefined && { turnDiffs: source.turnDiffs }),
  }
  if (request.promptFiles) full.messages = projectPromptFiles(full.messages)
  if (request.replyLayout && hasHtmlRenderFence(source.messages)) full.messages = await artifactLayoutStore.withReplyHtmlLayouts(full.messages)
  if (request.replyLayout) full.messages = await artifactLayoutStore.withArtifactLayouts(full.messages)
  if (readsLocalImages) full.messages = await withReplyImageSizes(full.messages, localImages.projectPath)
  if (request.turnItems) full.messages = withTurnItemBodies(full.messages)
  const work = compact ? projectConversationTurns(full, request) : undefined
  const blocks = known ? resumeHistoryPage(full, known) : null
  if (key && blocks) manifests.remember(key, blocks, full.messages, layoutRevision, work)
  const preparedAt = performance.now()
  return {
    result: work && request.workKeys ? selectWork(work, request.workKeys, before) : blocks?.result ?? full,
    fromManifest: false,
    timings: {
      blockCheckMs: blocksCheckedAt - startedAt,
      ...projectionTimings,
      activityMergeMs: activityMergedAt - projectedAt,
      preparationMs: preparedAt - activityMergedAt,
    },
  }
}
