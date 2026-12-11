import type { Attribution } from '@solus/contracts/user'
import {
  snapshotViewportLabel,
  type BrowserCaptureRequest,
  type BrowserEvidence,
  type BrowserEvidenceOptions,
  type BrowserEvidenceTarget,
  type BrowserPage,
  type BrowserRecordingResult,
  type BrowserRecordingStopRequest,
} from '@solus/contracts/browser-types'
import { resolveRepoRef } from '../git/git-helpers'
import { getExistingPR } from '../git/worktree-manager'
import { createLogger } from '../logger'
import { providerForRepo } from '../providers/registry'
import { videoMimeType } from '@solus/contracts/media-types'
import { writeAssetUpload } from '../data/assets/assets'
import { storedAssetPath } from '../data/assets/asset-paths'
import { commentOnTask } from '../data/tasks/task'
import { attributionOf, type Actor } from '../admission/actor'
import type { Principal } from '../admission/principal'
import { browserPageVisibleTo } from './page-audience'
import { currentPersonKey } from '../connection-credentials/acting-scope'
import { browserRegistry } from './browser-registry'
import { browserCaptureChatRef } from './capture-attachment'
import type { BrowserRecorder } from './browser-recorder'
import { pullRequestNumber } from './pull-request-link'
import { recordingRetention } from './recording-retention'


const log = createLogger('browser', 'browser-evidence.ts')

export async function captureEvidence(request: BrowserCaptureRequest, actor: Actor): Promise<BrowserEvidence> {
  const { screenshot, page } = await browserRegistry().capture(request.browserPageId)
  const stored = await writeAssetUpload({
    name: `browser-${request.browserPageId}.png`,
    mime: 'image/png',
    dataUrl: screenshot,
  })
  const evidence: BrowserEvidence = {
    browserPageId: request.browserPageId,
    assetId: stored.id,
    chat: browserCaptureChatRef(request.sessionId, stored.id),
    hostPath: storedAssetPath(stored.id),
    attachedTo: 'the asset store',
    url: page.url,
    viewport: snapshotViewportLabel(page.viewport),
    capturedAt: Date.now(),
  }
  if (!request.attach) return evidence

  const attached = await attachEvidence(stored.id, request.attach, {
    page,
    caption: request.caption,
    by: attributionOf(actor),
    actor,
  })
  evidence.attachedTo = attached.attachedTo
  if (attached.publishedUrl) evidence.publishedUrl = attached.publishedUrl
  log.info('browser_evidence_attached', {
    browserPageId: request.browserPageId,
    assetId: stored.id,
    target: request.attach.kind,
  })
  return evidence
}

interface EvidenceContext {
  page?: BrowserPage
  caption?: string | undefined
  by: Attribution
  actor: Actor
}

export async function attachEvidence(
  assetId: string,
  target: BrowserEvidenceTarget,
  context: EvidenceContext,
): Promise<{ attachedTo: string; publishedUrl?: string }> {
  const caption = context.caption?.trim() || (context.page ? describeCapture(context.page) : 'Browser capture')
  const isVideo = videoMimeType({ name: assetId }) !== null
  const filed = await fileEvidence(assetId, target, caption, isVideo, context)
  if (isVideo) {
    await recordingRetention().markFiled(assetId).catch((error) => {
      log.warn('browser_recording_mark_filed_failed', {
        assetId,
        message: error instanceof Error ? error.message : String(error),
      })
    })
  }
  return filed
}

async function fileEvidence(
  assetId: string,
  target: BrowserEvidenceTarget,
  caption: string,
  isVideo: boolean,
  { by, actor }: EvidenceContext,
): Promise<{ attachedTo: string; publishedUrl?: string }> {
  if (target.kind === 'task') {
    const details = await commentOnTask(actor, target.issueId, { body: `![${caption}](asset://${assetId})\n\n${caption}`, by })
    return { attachedTo: `task ${details.task.reference ?? target.issueId}` }
  }

  const repo = await resolveRepoRef(target.cwd)
  if (!repo) throw new Error('This checkout has no recognized git remote to attach evidence to.')
  const provider = providerForRepo(repo)
  if (!provider) throw new Error(`Unsupported git host ${repo.host}.`)
  if (!await provider.auth.hasCredential(repo.host, target.cwd)) {
    throw new Error('GitHub is not connected — connect it in Settings → Hosts → your host → Git.')
  }

  const publishedUrl = await provider.review.publishAsset(repo, assetId)
  const media = isVideo ? publishedUrl : `![${caption}](${publishedUrl})`
  await provider.review.addIssueComment(repo, target.number, `${media}\n\n${caption}`)
  return { attachedTo: `pull request #${target.number}`, publishedUrl }
}

export async function stopAndFileRecording(
  recorder: BrowserRecorder,
  request: BrowserRecordingStopRequest,
  by: Attribution,
  actor: Actor,
): Promise<BrowserRecordingResult> {
  const recording = await recorder.stop(request.browserPageId, currentPersonKey())
  const result: BrowserRecordingResult = { recording }
  if (!request.attach) return result
  try {
    const attached = await attachEvidence(recording.assetId, request.attach, {
      caption: request.caption?.trim() || `${recording.title || recording.url} — ${recording.viewport}`,
      by,
      actor,
    })
    result.attachedTo = attached.attachedTo
    if (attached.publishedUrl) result.publishedUrl = attached.publishedUrl
    log.info('browser_recording_attached', {
      browserPageId: request.browserPageId,
      assetId: recording.assetId,
      target: request.attach.kind,
    })
  } catch (error) {
    result.attachError = error instanceof Error ? error.message : String(error)
  }
  return result
}

function describeCapture(page: BrowserPage): string {
  return `${page.title || page.url} — ${snapshotViewportLabel(page.viewport)}`
}

export async function evidenceOptions(browserPageId: string, principal: Principal): Promise<BrowserEvidenceOptions> {
  const page = browserRegistry().get(browserPageId)
  if (!page || !await browserPageVisibleTo(principal, page) || page.target.kind !== 'url') return {}
  const { worktreePath, branch } = page.target
  const options: BrowserEvidenceOptions = {}
  if (worktreePath) options.worktreePath = worktreePath
  if (branch) options.branch = branch
  if (!worktreePath || !branch) return options

  const url = await getExistingPR(branch, worktreePath).catch(() => null)
  const number = url ? pullRequestNumber(url) : null
  if (url && number) options.pullRequest = { number, url }
  return options
}
