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
  'sessionId' | 'deferArtifactHtml' | 'deferArtifactUpdates' | 'replyLayout' | 'promptFiles' | 'turnItems' | 'knownHistoryBlocks'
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
  const key = request.knownHistoryBlocks
    ? manifests.sourceKey(manifestNamespace(providerKey, request, readsLocalImages), request.sessionId, !!request.deferArtifactHtml, cursorAt, source, activity)
    : null
  if (key && request.knownHistoryBlocks) {
    const resumed = manifests.resume(key, request.knownHistoryBlocks, layoutRevision)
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
  const blocks = request.knownHistoryBlocks ? resumeHistoryPage(full, request.knownHistoryBlocks) : null
  if (key && blocks) manifests.remember(key, blocks, full.messages, layoutRevision)
  const preparedAt = performance.now()
  return {
    result: blocks ? blocks.result : full,
    fromManifest: false,
    timings: {
      blockCheckMs: blocksCheckedAt - startedAt,
      ...projectionTimings,
      activityMergeMs: activityMergedAt - projectedAt,
      preparationMs: preparedAt - activityMergedAt,
    },
  }
}
