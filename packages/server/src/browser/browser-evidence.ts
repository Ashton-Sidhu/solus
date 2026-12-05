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
import { ANY_ORGANIZATION } from '../admission/principal'
import { currentPersonKey } from '../connection-credentials/acting-scope'
import { browserRegistry } from './browser-registry'
import { browserCaptureChatRef } from './capture-attachment'
import type { BrowserRecorder } from './browser-recorder'
import { pullRequestNumber } from './pull-request-link'
import { recordingRetention } from './recording-retention'

/**
 * The evidence loop: a capture that outlives the turn that took it.
 *
 * A screenshot the agent looked at and nobody else can see is half a check.
 * Everything here turns a browser page into a durable, shared artefact — an
 * asset the conversation renders, a comment on the task the work belongs to, or
 * an image in the pull request a human will actually read.
 *
 * The asset store is the single source of truth. Attaching to a task is
 * immediate and local, because Solus renders `asset://` itself. Publishing
 * outside Solus happens only for a pull request, and only then, because that is
 * the one destination that cannot read a local asset.
 */

const log = createLogger('browser', 'browser-evidence.ts')

/** Take the page's picture, store it, and file it where the caller asked. */
export async function captureEvidence(request: BrowserCaptureRequest, by: Attribution): Promise<BrowserEvidence> {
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
    by,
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
  /** Describes the capture when there is no caption. */
  page?: BrowserPage
  caption?: string | undefined
  /** Who filed it: the task comment is theirs. */
  by: Attribution
}

/**
 * File an already-stored capture.
 *
 * Separate from taking it so an agent's `browser_snapshot` — which has already
 * paid for the picture and written the asset — attaches the same bytes rather
 * than capturing the page a second time and filing a different moment.
 */
export async function attachEvidence(
  assetId: string,
  target: BrowserEvidenceTarget,
  context: EvidenceContext,
): Promise<{ attachedTo: string; publishedUrl?: string }> {
  const caption = context.caption?.trim() || (context.page ? describeCapture(context.page) : 'Browser capture')
  const isVideo = videoMimeType({ name: assetId }) !== null
  const filed = await fileEvidence(assetId, target, caption, isVideo, context.by)
  // A filed recording is kept; an unfiled one is swept after a day.
  // The comment is already posted, so an index that cannot be written is
  // logged rather than reported as a failed filing.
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
  by: Attribution,
): Promise<{ attachedTo: string; publishedUrl?: string }> {
  if (target.kind === 'task') {
    // The capture is a provider comment: the asset is published to GitHub or
    // Jira first. A file the provider cannot hold is refused with the reason,
    // so the capture control can say so; nothing stays on this host only.
    const details = await commentOnTask(ANY_ORGANIZATION, target.issueId, { body: `![${caption}](asset://${assetId})\n\n${caption}`, by })
    return { attachedTo: `task ${details.task.reference ?? target.issueId}` }
  }

  const repo = await resolveRepoRef(target.cwd)
  if (!repo) throw new Error('This checkout has no recognized git remote to attach evidence to.')
  const provider = providerForRepo(repo)
  if (!provider) throw new Error(`Unsupported git host ${repo.host}.`)
  // The checkout's own credential counts here — a dispatched worktree publishes
  // as the device that owns it, and may be the only credential this host has.
  if (!await provider.auth.hasCredential(repo.host, target.cwd)) {
    throw new Error('GitHub is not connected — connect it in Settings → Hosts → your host → Git.')
  }

  // The bytes go to the host's own attachment endpoint — the one its web
  // composer and `gh --attach` use — so evidence lands as a real attachment
  // rather than as a file committed into the repository.
  const publishedUrl = await provider.review.publishAsset(repo, assetId)
  // GitHub shows a player only for a bare attachment URL on its own line, and
  // ignores alt text on a video.
  const media = isVideo ? publishedUrl : `![${caption}](${publishedUrl})`
  await provider.review.addIssueComment(repo, target.number, `${media}\n\n${caption}`)
  return { attachedTo: `pull request #${target.number}`, publishedUrl }
}

/**
 * Stop a recording and, when asked, file it. Filing that fails does not fail
 * the stop: the recording is stored, and the result says why it was not filed.
 */
export async function stopAndFileRecording(
  recorder: BrowserRecorder,
  request: BrowserRecordingStopRequest,
  by: Attribution,
): Promise<BrowserRecordingResult> {
  const recording = await recorder.stop(request.browserPageId, currentPersonKey())
  const result: BrowserRecordingResult = { recording }
  if (!request.attach) return result
  try {
    const attached = await attachEvidence(recording.assetId, request.attach, {
      caption: request.caption?.trim() || `${recording.title || recording.url} — ${recording.viewport}`,
      by,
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

/** What the capture is of, in one line: the reader of a pull request has no
 *  other way to know which viewport they are looking at. */
function describeCapture(page: BrowserPage): string {
  return `${page.title || page.url} — ${snapshotViewportLabel(page.viewport)}`
}

/**
 * What this page's capture could be filed against.
 *
 * The pull request is looked up from the branch the page's worktree is on,
 * which is the only mapping that holds without a new index: the scanner already
 * attributes a dev server to a worktree, and a worktree is on exactly one
 * branch. A page with no worktree — a hand-typed URL, a remote site — has
 * nothing to offer, and says so by returning empty.
 */
export async function evidenceOptions(browserPageId: string): Promise<BrowserEvidenceOptions> {
  const page = browserRegistry().get(browserPageId)
  if (!page || page.target.kind !== 'url') return {}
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
