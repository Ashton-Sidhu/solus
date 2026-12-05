import { MAX_VIDEO_UPLOAD_BYTES } from '@solus/contracts/media-types'
import { toolAgentAttribution } from '../execution/agents/tools/agent-attribution'
import { statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'path'
import { z } from 'zod'
import {
  DEVICE_PRESETS,
  snapshotViewportLabel,
  viewportLabel,
  type BrowserInteractOp,
  type BrowserInteractResult,
  type BrowserDiscoveredTarget,
  type BrowserOpenRequest,
  type BrowserOrientation,
  type BrowserPage,
  type BrowserSnapshot,
  type BrowserSnapshotOptions,
  type BrowserEvidenceTarget,
  type BrowserRecordingStopRequest,
  type BrowserTarget,
  type BrowserViewportRequest,
  type BrowserWebVitals,
} from '@solus/contracts/browser-types'
import { agentToolImageFromDataUrl, type AgentTool, type AgentToolContext, type AgentToolImage, type AgentToolResult } from '../execution/agents/tools/agent-tool'
import { createLogger } from '../logger'
import { dataDir, resolveHomePath } from '../platform/paths'
import { writeAssetUpload } from '../data/assets/assets'
import { agentReadablePath } from '../data/assets/attachment-store'
import { attachEvidence, stopAndFileRecording } from './browser-evidence'
import { browserRecorder } from './browser-recorder'
import { browserProfiles, profileForOpen } from './browser-profiles'
import { browserRegistry, type BrowserSettleResult } from './browser-registry'
import { browserCaptureChatRef } from './capture-attachment'
import type { BrowserDialogAnswer } from './surface-driver'
import { refSelector, waitConditionExpression } from './page-script'
import { discoverBrowserTargets } from './target-scanner'
import { servedPages } from './served-pages'
import { currentPersonKey } from '../connection-credentials/acting-scope'

/**
 * The agent's half of the browser domain.
 *
 * Every verb addresses a *page*, never an engine, so an agent drives exactly
 * what the user is looking at rather than a private second browser. None of
 * them requires approval: browser browsing is sanctioned infrastructure, which
 * is the amendment to AGENTS.md rule 10 this feature carries (see
 * `docs/plans/cross-platform-visual-qa.md` §7).
 */

const log = createLogger('browser', 'browser-tools.ts')

const PRESET_IDS = DEVICE_PRESETS.map((preset) => preset.id).join(', ')

type BrowserToolFields = NonNullable<AgentTool['inputFields']>

/**
 * How long any browser verb may take before it is treated as never answering.
 *
 * A verb that fails tells the agent something; a verb that hangs tells it
 * nothing, and the turn simply stops — no error, no event, nothing in the
 * transcript. Every individual step below already has its own timeout; this is
 * the backstop that makes "the agent waits forever" unreachable no matter which
 * step is at fault.
 */
const VERB_DEADLINE_MS = 30_000
/** Waiting is this verb's whole job, so it is allowed to outlast the backstop. */
const WAIT_DEADLINE_MS = 90_000

/** Declares one browser verb with its own input type. Nothing here approves:
 *  the whole domain is auto-allowed, so the flag is set once rather than
 *  repeated and eventually mistyped. */
function browserTool<Fields extends BrowserToolFields>(spec: {
  name: string
  description: string
  inputFields: Fields
  deadlineMs?: number
  /** The page this verb works in, when it works in one: the host marks it as in
   *  use for the length of the call (ADR 0024). Declared per verb rather than
   *  sniffed off the input, because `browser_close` carries a page id and is
   *  not use of it. */
  pageOf?: (input: z.output<z.ZodObject<Fields>>) => string
  execute: (
    input: z.output<z.ZodObject<Fields>>,
    context: AgentToolContext,
  ) => Promise<AgentToolResult>
}): AgentTool {
  const deadlineMs = spec.deadlineMs ?? VERB_DEADLINE_MS
  return {
    name: spec.name,
    description: spec.description,
    inputFields: spec.inputFields,
    requiresApproval: false,
    execute: async (input, context) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      // SAFETY: `executeAgentTool` parses the call against these exact fields
      // before dispatching, so this is the tool's own validated input type.
      const parsed = input as z.output<z.ZodObject<Fields>>
      // Released in the `finally` below so a verb that threw or timed out cannot
      // leave the page unclosable. Taken inside the `try`, because
      // `browserRegistry()` throws on a host with no browser domain and that has
      // to reach the agent as a tool result.
      let releaseAgentUse: (() => void) | null = null
      try {
        if (spec.pageOf) {
          // The run acts as its person, so it drives only pages in that person's
          // jar (docs/plans/member-isolation.md §6).
          browserRegistry().assertDrivableBy(spec.pageOf(parsed), currentPersonKey())
          releaseAgentUse = browserRegistry()
            .beginAgentUse(spec.pageOf(parsed), spec.name, context.sessionId())
        }
        const work = spec.execute(parsed, context)
        return await Promise.race([
          work,
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error(
                `${spec.name} did not finish within ${Math.round(deadlineMs / 1000)}s. `
                + 'The browser guest stopped answering — check the dev server, or reopen the page.',
              )),
              deadlineMs,
            )
          }),
        ])
      } catch (err) {
        return { ok: false, text: err instanceof Error ? err.message : String(err) }
      } finally {
        clearTimeout(timer)
        releaseAgentUse?.()
      }
    },
  }
}

function ok(text: string): AgentToolResult {
  return { ok: true, text }
}

function fail(text: string): AgentToolResult {
  return { ok: false, text }
}

/** Which size the caller asked for. A preset wins when both are given: it
 *  carries touch and pixel ratio the two numbers cannot. */
function viewportRequestFrom(input: {
  preset?: string | undefined
  orientation?: BrowserOrientation | undefined
  width?: number | undefined
  height?: number | undefined
  touch?: boolean | undefined
}): BrowserViewportRequest | null {
  if (input.preset) {
    return { mode: 'preset', presetId: input.preset, orientation: input.orientation ?? 'portrait' }
  }
  if (input.width !== undefined && input.height !== undefined) {
    return { mode: 'custom', width: input.width, height: input.height, hasTouch: input.touch ?? false }
  }
  return null
}

function describePage(page: BrowserPage): string {
  const viewport = `${page.viewport.width}×${page.viewport.height} @${page.viewport.deviceScaleFactor}x `
    + `(${viewportLabel(page.viewport)}, ${page.viewport.orientation}`
    + `${page.viewport.hasTouch ? ', touch' : ''})`
  const lines = [
    `${page.browserPageId} — ${page.label}`,
    `  url: ${page.url || '(none)'}${page.title ? ` — ${page.title}` : ''}`,
    `  viewport: ${viewport}`,
    `  appearance: ${page.appearance}   host: ${page.hostKind}   state: ${page.loadState}`,
    `  profile: ${page.profileId}`,
  ]
  if (page.problem) lines.push(`  problem: ${page.problem.kind} — ${page.problem.message}`)
  const dialog = browserRegistry().openDialog(page.browserPageId)
  if (dialog) lines.push(`  dialog: ${dialog.type} "${dialog.message}" is open — answer it with browser_dialog`)
  if (page.fileChooser) lines.push(`  file chooser: open — give it files with browser_upload on the file input`)
  if (page.openerPageId) lines.push(`  popup of: ${page.openerPageId} — it closes when that page closes or when it calls window.close()`)
  if (page.zoomFactor && page.zoomFactor !== 1) lines.push(`  zoom: ${Math.round(page.zoomFactor * 100)}%`)
  const download = page.downloads?.at(-1)
  if (download) lines.push(`  last download: ${download.fileName} (${download.sizeBytes} bytes)`)
  // The one page state that makes every other verb fail, so it is stated where
  // an agent reads the page rather than discovered by a refused command.
  if (page.devToolsOpen) {
    lines.push('  devtools: open — the user is inspecting this page, so it cannot be driven until they close it')
  }
  return lines.join('\n')
}

export const browserStatusAgentTool = browserTool({
  name: 'browser_status',
  description:
    'List the open browser pages and the running dev servers this host discovered as browser targets. '
    + 'Start here: a page you can already drive is faster than opening a new one. It also lists the '
    + 'browser profiles each project has: a project can hold several signed-in identities, and a page '
    + 'opens as one of them.',
  inputFields: {},
  execute: async () => {
    // Only the pages this run can drive: those in its person's jar.
    const personKey = currentPersonKey()
    const pages = browserRegistry().list().filter((page) => page.ownerKey === personKey)
    const targets = await discoverBrowserTargets()
    return ok([
      pages.length
        ? `Open browser pages:\n${pages.map(describePage).join('\n')}`
        : 'No browser pages are open.',
      targets.length
        ? `Discovered dev servers:\n${targets
          .map((target) => `  ${target.url}${target.branch ? ` — ${target.branch}` : ''}${target.title ? ` — ${target.title}` : ''}`)
          .join('\n')}`
        : 'No running dev servers were discovered. Solus does not start them; start one in your own shell first.',
      personKey === null ? '' : describeProfiles(personKey, targets),
      `Device presets: ${PRESET_IDS}`,
    ].filter(Boolean).join('\n\n'))
  },
})

/**
 * The run's person's profiles in the projects behind the discovered targets.
 *
 * Taken off the scan rather than from a parameter, for the same reason
 * attribution is: the agent knows a URL, and the host knows which project serves
 * it and which identities that project has signed in. A project with only its
 * automatic profile is left out — there is nothing there to choose between.
 */
function describeProfiles(personKey: string, targets: BrowserDiscoveredTarget[]): string {
  const roots = [...new Set(targets.flatMap((target) => (target.projectRoot ? [target.projectRoot] : [])))]
  const lines: string[] = []
  for (const root of roots) {
    const set = browserProfiles(personKey, root)
    if (set.profiles.length <= 1) continue
    lines.push(
      `  ${root}: ${set.profiles
        .map((profile) => `${profile.id}${profile.id === set.defaultProfileId ? ' (default)' : ''} - ${profile.name}`)
        .join(', ')}`,
    )
  }
  return lines.length ? `Browser profiles:\n${lines.join('\n')}` : ''
}

export const browserOpenAgentTool = browserTool({
  name: 'browser_open',
  description:
    'Open a browser page on a URL and show it in the user\'s browser pane. It fills the pane unless '
    + 'you name a device preset. Pass show: false for a background check the user does not need to '
    + 'watch: the page is rendered on this host and is yours to drive whether or not anyone is looking. '
    + 'A page on a dev server that you started closes when you stop that server and it does not listen again within 15 seconds.',
  inputFields: {
    url: z.string().describe('The dev-server URL to browser, e.g. http://localhost:5173/'),
    preset: z.string().optional().describe(
      `Device preset id, when the check is about a device. One of: ${PRESET_IDS}. Omit to fill the pane.`,
    ),
    orientation: z.enum(['portrait', 'landscape']).optional(),
    appearance: z.enum(['system', 'light', 'dark']).optional(),
    label: z.string().optional().describe('Page-strip label. Defaults to the worktree branch or the port.'),
    show: z.boolean().optional().describe(
      'Put the page in front of the user, opening their browser pane. Default true. Pass false for '
      + 'background automation.',
    ),
    profile: z.string().optional().describe(
      'Browser profile id, when the check is about a particular signed-in identity — a project can '
      + 'have several. browser_status lists the ids. Omit to use the project\'s chosen default.',
    ),
  },
  execute: async (input, context) => {
    // Attribution comes off the scan rather than the caller: the agent knows a
    // URL, the host knows which worktree is serving it.
    const match = (await discoverBrowserTargets()).find((found) => samePort(found.url, input.url))
    const target: BrowserTarget = { kind: 'url', url: input.url }
    if (match?.worktreePath) target.worktreePath = match.worktreePath
    if (match?.branch) target.branch = match.branch
    if (match?.projectRoot) target.projectRoot = match.projectRoot

    // An agent that opens a page is usually working where the user can watch,
    // so the page is shown unless the agent says the check is background work.
    const request: BrowserOpenRequest = { target, requestSurface: input.show !== false }
    if (input.preset) request.presetId = input.preset
    if (input.orientation) request.orientation = input.orientation
    if (input.appearance) request.appearance = input.appearance
    if (input.label) request.label = input.label
    // The project's chosen default when the agent named none, and a refusal when
    // it named one this project does not have — resolved before the page exists.
    // The page opens in the run's person's jar; the host's own work gets an unsaved one.
    const personKey = currentPersonKey()
    request.profileId = profileForOpen(personKey, target.projectRoot, input.profile)

    // The session rides along so a client shows the page beside that session's
    // conversation only, not over whichever one the user is reading.
    const sessionId = context.sessionId()
    const page = browserRegistry().open(request, personKey, sessionId)
    browserRegistry().noteAgentUse(page.browserPageId, 'browser_open', sessionId)
    // A page on a server this session started closes when that server stops for good.
    if (sessionId) void servedPages().follow(page.browserPageId, page.url, sessionId)
    return ok(`${describePage(page)}\n\nUse browser_snapshot with this browserPageId to see it.`)
  },
})

export const browserCloseAgentTool = browserTool({
  name: 'browser_close',
  description: 'Close a browser page. Do this for pages you opened and no longer need.',
  inputFields: { browserPageId: z.string() },
  execute: async (input, context) => {
    // No `pageOf`: tidying up a page is not use of it. The close is forced when
    // the page is this session's own — asking a user to confirm an agent's own
    // cleanup would be a prompt about nothing — and refused when another
    // session is in the middle of driving it.
    const registry = browserRegistry()
    registry.assertDrivableBy(input.browserPageId, currentPersonKey())
    const user = registry.get(input.browserPageId)?.agentUse?.sessionId
    const own = !user || user === context.sessionId()
    const result = await registry.close(input.browserPageId, { force: own })
    if (!result.closed) {
      return fail(`Another session is ${result.agentUse.verb} on ${input.browserPageId} right now. Leave it open.`)
    }
    return ok(`Closed ${input.browserPageId}.`)
  },
})

export const browserNavigateAgentTool = browserTool({
  name: 'browser_navigate',
  description:
    'Move a browser page: go to a URL, go back or forward, or reload. It returns when the page has loaded '
    + 'and its content has stopped changing, or after 3 seconds, and says which, with the text on screen. '
    + 'An app can still be starting then: wait for what you expect with browser_wait_for before a snapshot.',
  inputFields: {
    browserPageId: z.string(),
    action: z.enum(['goto', 'back', 'forward', 'reload']),
    url: z.string().optional().describe('Required when action is "goto".'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    if (input.action === 'goto' && !input.url) return fail('browser_navigate with "goto" requires a url.')
    await browserRegistry().navigate(
      input.browserPageId,
      input.action === 'goto' ? { kind: 'goto', url: input.url ?? '' } : { kind: input.action },
    )
    return ok(describeSettle(input.browserPageId, input.action, await browserRegistry().settle(input.browserPageId)))
  },
})

export const browserResizeAgentTool = browserTool({
  name: 'browser_resize',
  description:
    'Put a browser page at another viewport, by device preset or by exact size. A preset is real device '
    + 'emulation — touch, device pixel ratio, and user agent change with it, so mobile layouts behave as '
    + 'they do on the device. An exact width and height is the way to check a specific breakpoint.',
  inputFields: {
    browserPageId: z.string(),
    preset: z.string().optional().describe(`One of: ${PRESET_IDS}. Omit when giving width and height.`),
    orientation: z.enum(['portrait', 'landscape']).optional().describe('Preset only.'),
    width: z.number().optional().describe('CSS pixels. Use with height for a size no preset covers.'),
    height: z.number().optional(),
    touch: z.boolean().optional().describe('Emulate touch at a custom size. Default false.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    const request = viewportRequestFrom(input)
    if (!request) return fail('browser_resize needs either a preset, or both width and height.')
    await browserRegistry().setViewport(input.browserPageId, request)
    const page = browserRegistry().get(input.browserPageId)
    return ok(page ? describePage(page) : `Resized ${input.browserPageId}.`)
  },
})

export const browserAppearanceAgentTool = browserTool({
  name: 'browser_set_appearance',
  description: 'Force a browser page into light or dark mode, or follow the system, via emulated media.',
  inputFields: { browserPageId: z.string(), appearance: z.enum(['system', 'light', 'dark']) },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    await browserRegistry().setAppearance(input.browserPageId, input.appearance)
    return ok(`${input.browserPageId} is now rendering as ${input.appearance}.`)
  },
})

export const browserSnapshotAgentTool = browserTool({
  name: 'browser_snapshot',
  description:
    'See a browser page: a screenshot you see in the result, the interactive elements with '
    + 'their refs and Svelte source locations, and the console and network history the page has '
    + 'accumulated, plus the page\'s Web Vitals (TTFB, FCP, LCP, CLS) so a layout that looks right '
    + 'but paints slowly is visible too. It also gives the text on screen, says when the page is still loading '
    + 'or changed during the capture, and names what covers an element. When it says so, the picture can be '
    + 'wrong: wait for the page with browser_wait_for and take the snapshot again. '
    + 'This is how you verify a UI change at a viewport instead of guessing. The user '
    + 'sees the screenshot in the conversation as soon as you take it, so report what you found '
    + 'rather than narrating the picture. Pass attach_to_issue_id or attach_to_pr_number to file the '
    + 'capture where it will outlive this session — a UI change needs before/after images on its '
    + 'pull request, and this is how they get there.',
  inputFields: {
    browserPageId: z.string(),
    screenshot: z.boolean().optional().describe('Default true. Set false for structure only.'),
    maxElements: z.number().optional().describe('Cap on returned elements. Default 120.'),
    attach_to_issue_id: z.string().optional().describe(
      'File the capture as a comment on this issue. It renders inline in Solus and stays local.',
    ),
    attach_to_pr_number: z.number().optional().describe(
      'File the capture as a comment on this pull request. The image is published to the repository '
      + 'first, because a pull request cannot render a Solus-local asset.',
    ),
    caption: z.string().optional().describe('What the capture shows. Defaults to the page and its viewport.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input, context) => {
    const options: BrowserSnapshotOptions = {}
    if (input.screenshot !== undefined) options.screenshot = input.screenshot
    if (input.maxElements !== undefined) options.maxElements = input.maxElements
    const snapshot = await browserRegistry().snapshot(input.browserPageId, options)
    const { text, assetId, image } = await renderSnapshot(snapshot)
    // Filing happens against the asset the snapshot already wrote, never a
    // second capture: two pictures of "the same" moment are two moments.
    const filed = assetId ? await fileCapture(input, assetId, snapshot, context) : null
    // The capture is published to the conversation here rather than left to the
    // agent's reply. A visual check the person who asked for it cannot see is
    // half a check, and asking the model to remember to paste a link would make
    // whether they see it depend on the model.
    if (assetId) {
      context.emit({
        type: 'browser_snapshot_captured',
        snapshot: {
          browserPageId: snapshot.browserPageId,
          assetId,
          chat: browserCaptureChatRef(context.sessionId(), assetId),
          url: snapshot.url,
          title: snapshot.title,
          viewport: snapshotViewportLabel(snapshot.viewport),
          appearance: snapshot.appearance,
          elementCount: snapshot.elements.length,
          consoleErrors: snapshot.console.filter((entry) => entry.level === 'error').length,
          capturedAt: snapshot.capturedAt,
        },
      })
    }
    const result = ok(filed ? `${text}\n\n${filed}` : text)
    if (image) result.images = [image]
    return result
  },
})

/**
 * File a snapshot the caller asked to keep.
 *
 * A failed attach must not fail the snapshot: the agent looked at the page, and
 * that answer is still worth having. The problem is reported in the result text
 * instead, where the agent can act on it — usually by connecting GitHub.
 */
async function fileCapture(
  input: { attach_to_issue_id?: string | undefined; attach_to_pr_number?: number | undefined; caption?: string | undefined },
  assetId: string,
  snapshot: BrowserSnapshot,
  context: AgentToolContext,
): Promise<string | null> {
  const target = evidenceTargetFrom(input, context)
  if (!target) return null
  const page = browserRegistry().get(snapshot.browserPageId)
  if (!page) return 'The browser page closed before the capture could be filed.'
  try {
    const by = await toolAgentAttribution({ sessionId: context.sessionId(), agentProvider: context.provider })
    const attached = await attachEvidence(assetId, target, { page, caption: input.caption, by })
    return `Filed on ${attached.attachedTo}.${attached.publishedUrl ? ` Published at ${attached.publishedUrl}` : ''}`
  } catch (error) {
    return `The capture was stored but not filed: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** A pull request is addressed by number plus the checkout it belongs to — the
 *  session's own working directory, because that is the one the agent is in. */
function evidenceTargetFrom(
  input: { attach_to_issue_id?: string | undefined; attach_to_pr_number?: number | undefined },
  context: AgentToolContext,
): BrowserEvidenceTarget | null {
  if (input.attach_to_issue_id) return { kind: 'task', issueId: input.attach_to_issue_id }
  if (input.attach_to_pr_number) return { kind: 'pr', number: input.attach_to_pr_number, cwd: context.cwd }
  return null
}

export const browserRecordStartAgentTool = browserTool({
  name: 'browser_record_start',
  description:
    'Start recording a browser page to an MP4. Record when the thing to show moves: an animation, a '
    + 'transition, timing, focus moving, a flicker, or a flow of more than one step. A still screenshot '
    + 'from browser_snapshot is enough for layout. Clicks and key presses show on the recording. Drive '
    + 'the page as usual, then call browser_record_stop. A recording stops by itself after 5 minutes or at the 50 MiB size limit.',
  inputFields: { browserPageId: z.string() },
  pageOf: (input) => input.browserPageId,
  execute: async (input, context) => {
    const state = await browserRecorder().start(input.browserPageId, 'agent', context.sessionId())
    return ok(`Recording ${input.browserPageId} since ${new Date(state.startedAt).toISOString()}. `
      + `The recording limit is 50 MiB (maxSizeBytes: ${MAX_VIDEO_UPLOAD_BYTES}). `
      + 'Call browser_record_stop to save the captured video.')
  },
})

export const browserRecordStopAgentTool = browserTool({
  name: 'browser_record_stop',
  description:
    'Stop recording a browser page and save the MP4. The user sees the recording in the conversation '
    + 'as soon as it stops. Pass attach_to_issue_id or attach_to_pr_number to file it where it will '
    + 'outlive this session — a recording that is not filed is deleted after a day.',
  inputFields: {
    browserPageId: z.string(),
    attach_to_issue_id: z.string().optional().describe(
      'File the recording as a comment on this issue. It plays inline in Solus and stays local.',
    ),
    attach_to_pr_number: z.number().optional().describe(
      'File the recording as a comment on this pull request. The video is uploaded to GitHub first, '
      + 'because a pull request cannot play a Solus-local asset.',
    ),
    caption: z.string().optional().describe('What the recording shows. Defaults to the page and its viewport.'),
  },
  // Saving and uploading up to 50 MB can outlast the default backstop.
  deadlineMs: 180_000,
  pageOf: (input) => input.browserPageId,
  execute: async (input, context) => {
    const request: BrowserRecordingStopRequest = { browserPageId: input.browserPageId }
    const target = evidenceTargetFrom(input, context)
    if (target) request.attach = target
    if (input.caption) request.caption = input.caption
    const result = await stopAndFileRecording(browserRecorder(), request, await toolAgentAttribution({ sessionId: context.sessionId(), agentProvider: context.provider }))
    const { recording } = result
    // Published here, not left to the reply, for the reason browser_snapshot
    // publishes its capture: the user must see it whatever the model writes.
    context.emit({
      type: 'browser_recording_captured',
      recording: recording.chat?.sessionId === context.sessionId()
        ? recording
        : { ...recording, chat: undefined },
    })
    const caption = input.caption?.trim() || `${recording.title || recording.url} — ${recording.viewport}`
    const lines = [
      `Saved a ${Math.round(recording.durationMs / 1000)}s recording `
      + `(${(recording.sizeBytes / 1024 / 1024).toFixed(1)} MB): ${recording.hostPath}`,
      `To show it in a reply, paste: ![${caption}](${recording.hostPath})`,
    ]
    if (recording.stoppedBy) lines.push(`It stopped early: ${recording.stoppedBy}.`)
    if (result.attachedTo) {
      lines.push(`Filed on ${result.attachedTo}.${result.publishedUrl ? ` Published at ${result.publishedUrl}` : ''}`)
    }
    if (result.attachError) lines.push(`The recording was stored but not filed: ${result.attachError}`)
    return ok(lines.join('\n'))
  },
})

export const browserClickAgentTool = browserTool({
  name: 'browser_click',
  description: 'Click an element in a browser page, named by a ref from browser_snapshot.',
  inputFields: {
    browserPageId: z.string(),
    ref: z.string().describe('An element ref from browser_snapshot: e4, or [data-solus-browser-ref="e4"].'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, { kind: 'click', ref: refSelector(input.ref) }),
})

export const browserTypeAgentTool = browserTool({
  name: 'browser_type',
  description: 'Type text into a field in a browser page.',
  inputFields: {
    browserPageId: z.string(),
    ref: z.string().describe('An element ref from browser_snapshot.'),
    text: z.string(),
    clear: z.boolean().optional().describe('Empty the field first. Default false.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    const op: BrowserInteractOp = { kind: 'type', ref: refSelector(input.ref), text: input.text }
    if (input.clear !== undefined) op.clear = input.clear
    return interact(input.browserPageId, op)
  },
})

export const browserPressAgentTool = browserTool({
  name: 'browser_press',
  description:
    'Press a key in a browser page — Enter, Tab, Escape, Backspace, Delete, or an Arrow key. '
    + 'Solus is keyboard-first, so this is how you verify a shortcut actually works.',
  inputFields: { browserPageId: z.string(), key: z.string() },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, { kind: 'press', key: input.key }),
})

export const browserScrollAgentTool = browserTool({
  name: 'browser_scroll',
  description: 'Scroll a browser page, or a scrollable element inside it, by a pixel delta.',
  inputFields: {
    browserPageId: z.string(),
    deltaY: z.number().describe('Positive scrolls down.'),
    ref: z.string().optional().describe('Scroll over this element instead of the page centre.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    const op: BrowserInteractOp = { kind: 'scroll', deltaY: input.deltaY }
    if (input.ref) op.ref = refSelector(input.ref)
    return interact(input.browserPageId, op)
  },
})

export const browserEvaluateAgentTool = browserTool({
  name: 'browser_evaluate',
  description:
    'Evaluate a JavaScript expression inside a browser page and return its JSON value. Use it to read '
    + 'computed styles, element counts, or app state that a screenshot cannot show.',
  inputFields: {
    browserPageId: z.string(),
    expression: z.string().describe('A JavaScript expression, not a statement list.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, { kind: 'evaluate', expression: input.expression }),
})

export const browserWaitForAgentTool = browserTool({
  name: 'browser_wait_for',
  description:
    'Wait until a browser page shows what you expect: some text, an element, a URL, or a JavaScript '
    + 'expression that is truthy. Every condition you give must hold. Use this after a navigation or an '
    + 'interaction that loads or animates, instead of sleeping, and before a snapshot of an app that starts up.',
  inputFields: {
    browserPageId: z.string(),
    text: z.string().optional().describe('Text the page must show. Case counts.'),
    selector: z.string().optional().describe('A CSS selector that must match an element with a size.'),
    urlIncludes: z.string().optional().describe('Text the page URL must contain.'),
    expression: z.string().optional().describe('A JavaScript expression that must be truthy.'),
    timeoutMs: z.number().optional().describe('Default 5000.'),
  },
  deadlineMs: WAIT_DEADLINE_MS,
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    const conditions: Parameters<typeof waitConditionExpression>[0] = {}
    if (input.text !== undefined) conditions.text = input.text
    if (input.selector !== undefined) conditions.selector = input.selector
    if (input.urlIncludes !== undefined) conditions.urlIncludes = input.urlIncludes
    if (input.expression !== undefined) conditions.expression = input.expression
    const named = Object.entries(conditions).map(([name, value]) => `${name} ${JSON.stringify(value)}`)
    if (!named.length) return fail('browser_wait_for needs text, selector, urlIncludes, or expression.')
    const op: BrowserInteractOp = { kind: 'waitFor', expression: waitConditionExpression(conditions) }
    if (input.timeoutMs !== undefined) op.timeoutMs = input.timeoutMs
    const result = await browserRegistry().interact(input.browserPageId, op)
    if (!result.ok && result.message?.startsWith('Timed out')) {
      return fail(`Timed out after ${op.timeoutMs ?? 5000}ms waiting for ${named.join(', ')}.`)
    }
    return toolResult(result)
  },
})

export const browserHoverAgentTool = browserTool({
  name: 'browser_hover',
  description: 'Move the mouse over an element in a browser page, to show its tooltip, hover menu, or hover style.',
  inputFields: {
    browserPageId: z.string(),
    ref: z.string().describe('An element ref from browser_snapshot.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, { kind: 'hover', ref: refSelector(input.ref) }),
})

export const browserSelectAgentTool = browserTool({
  name: 'browser_select',
  description:
    'Choose options in a native <select> in a browser page, by option value or visible label. A click '
    + 'cannot do this: the browser draws the option list outside the page. A custom dropdown is not a '
    + '<select>: click it open, then click the option.',
  inputFields: {
    browserPageId: z.string(),
    ref: z.string().describe('The ref of the <select> from browser_snapshot.'),
    values: z.array(z.string()).min(1).describe('One value or label, or more for a <select multiple>.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, { kind: 'select', ref: refSelector(input.ref), values: input.values }),
})

export const browserDragAgentTool = browserTool({
  name: 'browser_drag',
  description:
    'Drag an element onto another element in a browser page, for example a card to another column or '
    + 'an item to a new place in a list. Both elements must show on screen together.',
  inputFields: {
    browserPageId: z.string(),
    ref: z.string().describe('The ref of the element to drag, from browser_snapshot.'),
    toRef: z.string().describe('The ref of the element to drop it on.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, {
    kind: 'drag',
    ref: refSelector(input.ref),
    toRef: refSelector(input.toRef),
  }),
})

export const browserUploadAgentTool = browserTool({
  name: 'browser_upload',
  description:
    'Give files on this host to a file input in a browser page, as if the user chose them. Name the '
    + '<input type=file>, its label, or the upload button beside it. Do not click the upload button '
    + 'first: that opens the system file chooser, which you cannot use.',
  inputFields: {
    browserPageId: z.string(),
    ref: z.string().describe('The ref of the file input, its label, or the upload button, from browser_snapshot.'),
    paths: z.array(z.string()).min(1).describe('Files on this host. A relative path is read from your working directory.'),
  },
  pageOf: (input) => input.browserPageId,
  execute: async (input, context) => {
    const paths = input.paths.map((path) => {
      const expanded = resolveHomePath(path)
      return isAbsolute(expanded) ? expanded : resolve(resolveHomePath(context.cwd), expanded)
    })
    const missing = paths.filter((path) => !isFile(path))
    if (missing.length) return fail(`These are not files on this host: ${missing.join(', ')}`)
    await browserRegistry().setInputFiles(input.browserPageId, refSelector(input.ref), paths)
    return ok(`Gave ${paths.length === 1 ? paths[0] : `${paths.length} files`} to the file input.`)
  },
})

export const browserDialogAgentTool = browserTool({
  name: 'browser_dialog',
  description:
    'Answer a JavaScript alert, confirm, or prompt in a browser page. A dialog stops the page until it '
    + 'is answered. When a dialog is open, this answers it. Otherwise it gives the answer for the next '
    + 'dialog: call it before the action that opens one, and that action does not stop on it. Without an '
    + 'answer given first, a page on a headless host dismisses each dialog.',
  inputFields: {
    browserPageId: z.string(),
    accept: z.boolean().describe('True accepts (OK), false dismisses (Cancel).'),
    promptText: z.string().optional().describe('The text a prompt returns when accepted.'),
  },
  // Not `pageOf`: the action that opened the dialog can still be in use of the page.
  execute: async (input) => {
    const answer: BrowserDialogAnswer = { accept: input.accept }
    if (input.promptText !== undefined) answer.promptText = input.promptText
    browserRegistry().assertDrivableBy(input.browserPageId, currentPersonKey())
    const answered = await browserRegistry().answerDialog(input.browserPageId, answer)
    const verb = input.accept ? 'Accepted' : 'Dismissed'
    return ok(answered
      ? `${verb} the ${answered.type} dialog "${answered.message}".`
      : `No dialog is open. The next dialog on ${input.browserPageId} will be ${input.accept ? 'accepted' : 'dismissed'}.`)
  },
})

async function interact(browserPageId: string, op: BrowserInteractOp): Promise<AgentToolResult> {
  return toolResult(await browserRegistry().interact(browserPageId, op))
}

function toolResult(result: BrowserInteractResult): AgentToolResult {
  if (!result.ok) return fail(result.message ?? 'The browser page rejected that operation.')
  const done = result.value ? `ok — ${result.value}` : 'ok'
  return ok(result.message ? `${done}\n${result.message}` : done)
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * A snapshot as an agent should receive it: the image in the result, so it
 * looks at the page in the same call, and the structure inline. The image is
 * also on disk, in the asset store evidence publishes from; a capture too large
 * for a tool result is read from there.
 *
 * The stored id comes back with the text because the conversation needs it too:
 * the caller publishes it so the user sees the same capture the agent did.
 */
async function renderSnapshot(
  snapshot: BrowserSnapshot,
): Promise<{ text: string; assetId: string | null; image: AgentToolImage | null }> {
  const lines: string[] = [
    `${snapshot.url} — ${snapshot.title || '(untitled)'}`,
    `viewport ${snapshot.viewport.width}×${snapshot.viewport.height} @${snapshot.viewport.deviceScaleFactor}x `
    + `(${viewportLabel(snapshot.viewport)}, ${snapshot.viewport.orientation}), appearance ${snapshot.appearance}`,
  ]
  // First, because each one says the rest of the result may not be the page
  // the agent wants to judge.
  lines.push(...snapshotWarnings(snapshot), `visible text: ${snapshot.visibleText || '(none)'}`)
  let assetId: string | null = null
  let image: AgentToolImage | null = null

  if (snapshot.screenshot) {
    // Logged like the registry's own stages: this write is the last thing a
    // snapshot does, so without a line here a stall in the asset store looks
    // exactly like a stall in the capture.
    const startedAt = Date.now()
    const stored = await writeAssetUpload({
      name: `browser-${snapshot.browserPageId}.png`,
      mime: 'image/png',
      dataUrl: snapshot.screenshot,
    })
    log.debug('browser_snapshot_stage', {
      browserPageId: snapshot.browserPageId,
      stage: 'asset',
      detail: stored.id,
      ms: Date.now() - startedAt,
    })
    assetId = stored.id
    // The user gets the same capture as a card in the conversation, published
    // by the caller — so nothing here asks the model to remember to show it.
    image = await agentToolImageFromDataUrl(snapshot.screenshot)
    const path = await agentReadablePath(join(dataDir(), 'assets', stored.id))
    lines.push(image ? `screenshot: attached to this result, scaled down; full resolution saved at ${path}` : `screenshot: ${path}  (too large to attach; read this path to look at it)`)
  }

  // Between the picture and the structure on purpose: a page can look correct
  // and take four seconds to paint, and the numbers that say so are the ones a
  // screenshot can never carry.
  const vitals = snapshot.vitals ? describeVitals(snapshot.vitals) : ''
  if (vitals) lines.push(`web vitals: ${vitals}`)

  lines.push('', `elements (${snapshot.elements.length}):`)
  for (const element of snapshot.elements) {
    const source = element.source ? `  ${element.source.file}:${element.source.line}` : ''
    const identifier = element.identifier ? ` #${element.identifier}` : ''
    const covered = element.coveredBy ? `  (covered by ${element.coveredBy})` : ''
    lines.push(
      `  ${element.ref} ${element.role}${identifier} "${element.label}" `
      + `@${element.rect.x},${element.rect.y} ${element.rect.width}×${element.rect.height}${source}${covered}`,
    )
  }

  const loud = snapshot.console.filter((entry) => entry.level === 'error' || entry.level === 'warn')
  if (loud.length) {
    lines.push('', `console (${loud.length} warnings/errors of ${snapshot.console.length} entries):`)
    for (const entry of loud.slice(-20)) lines.push(`  [${entry.level}] ${entry.text}`)
  }

  const failures = snapshot.network.filter((entry) => entry.failure || entry.status >= 400)
  if (failures.length) {
    lines.push('', `network failures (${failures.length}):`)
    for (const entry of failures.slice(-20)) {
      lines.push(`  ${entry.status || '-'} ${entry.url || '(unknown)'}${entry.failure ? ` — ${entry.failure}` : ''}`)
    }
  }

  return { text: lines.join('\n'), assetId, image }
}

/** The reasons a snapshot may not show the page as it is. */
function snapshotWarnings(snapshot: BrowserSnapshot): string[] {
  const warnings: string[] = []
  if (snapshot.loading) warnings.push('state: the document is still loading.')
  if (snapshot.changedDuringCapture === 'navigation') {
    warnings.push('warning: the page navigated during this snapshot. The picture and the elements can be of different pages.')
  }
  if (snapshot.changedDuringCapture === 'content') {
    warnings.push('warning: the page changed during this snapshot. The picture and the elements can differ; '
      + 'wait for the page with browser_wait_for and take the snapshot again.')
  }
  const cover = commonCover(snapshot.elements)
  if (cover) {
    warnings.push(`warning: ${cover} covers most of the elements below. An overlay or a loading screen is in front of the page.`)
  }
  return warnings
}

/** What covers more than half of the elements, when one thing does: a
 *  loading screen or a modal in front of the page, rather than one tooltip. */
function commonCover(elements: BrowserSnapshot['elements']): string | null {
  const counts = new Map<string, number>()
  for (const element of elements) {
    if (element.coveredBy) counts.set(element.coveredBy, (counts.get(element.coveredBy) ?? 0) + 1)
  }
  for (const [cover, count] of counts) if (count * 2 > elements.length) return cover
  return null
}

/** What a navigation reached, in the words the next step needs. */
function describeSettle(browserPageId: string, action: string, settle: BrowserSettleResult): string {
  const lines = [
    `Navigated ${browserPageId} (${action}). Now at ${settle.url} — ${settle.title || '(untitled)'}.`,
    settle.settled
      ? `The page loaded and stopped changing after ${settle.waitedMs}ms.`
      : `The page was still ${settle.loading ? 'loading' : 'changing'} after ${settle.waitedMs}ms.`,
    `visible text: ${settle.visibleText || '(none)'}`,
  ]
  if (!settle.settled || !settle.visibleText) {
    lines.push('If the app is still starting, wait for what you expect with browser_wait_for before you take a snapshot.')
  }
  return lines.join('\n')
}

/**
 * The page's load timings, in the vocabulary an agent already knows.
 *
 * Named metrics rather than raw fields, because "LCP 2400ms" is a fact the model
 * can weigh against a published threshold while "largestContentfulPaint: 2400"
 * is a number it has to be told the meaning of. Absent metrics are simply left
 * out — a page still loading has no load time, and printing a zero would be a
 * measurement nobody took.
 */
function describeVitals(vitals: BrowserWebVitals): string {
  const parts: string[] = []
  if (vitals.ttfbMs !== undefined) parts.push(`TTFB ${vitals.ttfbMs}ms`)
  if (vitals.fcpMs !== undefined) parts.push(`FCP ${vitals.fcpMs}ms`)
  if (vitals.lcpMs !== undefined) parts.push(`LCP ${vitals.lcpMs}ms`)
  if (vitals.cls !== undefined) parts.push(`CLS ${vitals.cls}`)
  if (vitals.loadMs !== undefined) parts.push(`load ${vitals.loadMs}ms`)
  return parts.join(', ')
}

/** Two URLs name the same dev server when they name the same port — which is
 *  what `localhost` versus `127.0.0.1` versus a LAN address all come down to. */
function samePort(a: string, b: string): boolean {
  try {
    return new URL(a).port === new URL(b).port
  } catch {
    return false
  }
}
