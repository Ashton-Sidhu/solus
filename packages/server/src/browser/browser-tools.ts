import { bookmarkFields, findInBrowser } from '@solus/contracts/browser-library'
import { projectIdOfSession } from '../execution/agents/tools/project-catalog'
import { browserLibrary } from './browser-library'
import { browserWebviewHost } from './surface-driver'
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
import { actorFor } from '../admission/actor'
import { requireToolPrincipal, workspaceToolAuthority } from '../admission/workspace-tool-authority'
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


const log = createLogger('browser', 'browser-tools.ts')

const PRESET_IDS = DEVICE_PRESETS.map((preset) => preset.id).join(', ')

type BrowserToolFields = NonNullable<AgentTool['inputFields']>

const VERB_DEADLINE_MS = 30_000
const WAIT_DEADLINE_MS = 90_000

function browserTool<Fields extends BrowserToolFields>(spec: {
  name: string
  description: string
  inputFields: Fields
  deadlineMs?: number
  requiresApproval?: boolean
  pageOf?: (input: z.output<z.ZodObject<Fields>>) => string
  execute: (
    input: z.output<z.ZodObject<Fields>>,
    context: AgentToolContext,
  ) => Promise<AgentToolResult>
}): AgentTool {
  const deadlineMs = spec.deadlineMs ?? VERB_DEADLINE_MS
  const inputSchema = z.object(spec.inputFields)
  return {
    name: spec.name,
    description: spec.description,
    inputFields: spec.inputFields,
    requiresApproval: spec.requiresApproval ?? false,
    execute: async (input, context) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let releaseAgentUse: (() => void) | null = null
      try {
        const parsed = inputSchema.parse(input)
        if (spec.pageOf) {
          await browserRegistry().assertDrivableBy(spec.pageOf(parsed), currentPersonKey(), workspaceToolAuthority())
          browserRegistry().assertAgentAccess(spec.pageOf(parsed))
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
  if (page.linkSource) lines.push(`  opened from a link on: ${page.linkSource.browserPageId}`)
  if (page.zoomFactor && page.zoomFactor !== 1) lines.push(`  zoom: ${Math.round(page.zoomFactor * 100)}%`)
  const download = page.downloads?.at(-1)
  if (download) lines.push(`  last download: ${download.fileName} (${download.sizeBytes} bytes)`)
  if (page.devToolsOpen) {
    lines.push('  devtools: open — the user is inspecting this page, so it cannot be driven until they close it')
  }
  return lines.join('\n')
}

export const browserHistoryAgentTool = browserTool({
  name: 'browser_history',
  description: 'With approval, search the signed-in person’s history for one open page’s profile. Specify a narrow query.',
  requiresApproval: true,
  inputFields: { browserPageId: z.string(), query: z.string().trim().min(2).max(256) },
  pageOf: input => input.browserPageId,
  execute: async input => {
    const page = browserRegistry().get(input.browserPageId)
    const owner = currentPersonKey()
    if (!owner || page?.target.kind !== 'url') return fail('Choose a browser page.')
    const result = browserLibrary(owner, { action: { kind: 'list' }, collection: 'history',
      query: input.query, projectRoot: page.target.projectRoot, profileId: page.profileId })
    return ok(JSON.stringify(result.items.slice(0, 10)))
  },
})

export const browserTabsAgentTool = browserTool({
  name: 'browser_tabs',
  description: 'Find an open browser tab by title or address. Private tabs and sign-in tabs are excluded.',
  inputFields: { query: z.string().trim().max(512).optional() },
  execute: async ({ query }) => {
    const owner = currentPersonKey()
    const term = query?.toLowerCase() ?? ''
    const pages = browserRegistry().list().filter(page => page.ownerKey === owner && !page.loginOnly && !page.temporaryId
      && (page.title + ' ' + page.url).toLowerCase().includes(term))
    return ok(JSON.stringify(pages.map(({ browserPageId, title, url, profileId }) => ({ browserPageId, title, url, profileId }))))
  },
})

export const browserProfilesAgentTool = browserTool({
  name: 'browser_profiles',
  description: 'List the available browser profiles for this page. Specify the profile id with browser_open.',
  inputFields: { browserPageId: z.string() },
  pageOf: input => input.browserPageId,
  execute: async ({ browserPageId }) => {
    const owner = currentPersonKey()
    const page = browserRegistry().get(browserPageId)
    if (!owner || page?.target.kind !== 'url') return fail('Choose a browser page.')
    return ok(JSON.stringify(browserProfiles(owner, page.target.projectRoot)))
  },
})

export const browserDownloadsAgentTool = browserTool({
  name: 'browser_downloads',
  description: 'Inspect completed downloads from the specified page. This returns file names, sizes, times and download ids.',
  inputFields: { browserPageId: z.string() },
  pageOf: input => input.browserPageId,
  execute: async input => ok(JSON.stringify(browserRegistry().get(input.browserPageId)?.downloads?.map(
    ({ fileName, sizeBytes, at, downloadId }) => ({ fileName, sizeBytes, at, downloadId })) ?? [])),
})

export const browserPermissionsAgentTool = browserTool({
  name: 'browser_permissions',
  description: 'Inspect this site’s remembered camera, microphone and clipboard decisions on the browser host.',
  inputFields: { browserPageId: z.string() },
  pageOf: input => input.browserPageId,
  execute: async input => ok(JSON.stringify(browserRegistry().sitePermissions(input.browserPageId))),
})

export const browserAuthenticateAgentTool = browserTool({
  name: 'browser_authenticate',
  description: 'Ask the user to sign in privately in a separate tab with this page’s profile. Wait for the user to finish and close the sign-in tab, then reload the original page. Never request passwords in chat.',
  requiresApproval: true,
  inputFields: { browserPageId: z.string() },
  execute: async ({ browserPageId }) => {
    const registry = browserRegistry()
    const owner = currentPersonKey()
    await registry.assertDrivableBy(browserPageId, owner, workspaceToolAuthority())
    registry.assertAgentAccess(browserPageId)
    const page = registry.get(browserPageId)
    if (!owner || page?.target.kind !== 'url' || !page.url.startsWith('https://')) return fail('Open an HTTPS page first.')
    registry.open({ target: { ...page.target, url: page.url }, profileId: page.profileId, loginOnly: true, requestSurface: true }, owner)
    return ok('Authentication requested. Wait for the user to close the sign-in tab.')
  },
})

export const browserCapabilitiesAgentTool = browserTool({
  name: 'browser_capabilities',
  description: 'Check which browser features this host offers before using them.',
  inputFields: {},
  execute: async () => ok(JSON.stringify({
    platform: process.platform,
    nativeBrowser: !!browserWebviewHost(),
    projectBookmarks: currentPersonKey() !== null,
    findInPage: true,
    temporaryTabs: true,
    loginTakeover: currentPersonKey() !== null,
    passkeys: browserWebviewHost()?.platformPasskeys ? 'Configured, requires site and system support' : process.platform === 'win32' && browserWebviewHost() ? 'Requires Windows verification' : 'Unavailable',
  })),
})

export const browserFindAgentTool = browserTool({
  name: 'browser_find',
  description: 'Select and scroll to the next or previous match in the open browser page.',
  inputFields: { browserPageId: z.string(), text: z.string().min(1).max(512), backwards: z.boolean().optional() },
  pageOf: input => input.browserPageId,
  execute: async input => interact(input.browserPageId, findInBrowser(input.text, input.backwards)),
})

export const browserBookmarksAgentTool = browserTool({
  name: 'browser_bookmarks',
  description: 'List or search the current project bookmarks, save or replace a bookmark by URL, or remove one. Use browser_open with the returned URL to visit it. Only use a URL without secrets.',
  requiresApproval: true,
  inputFields: {
    action: z.enum(['list', 'save', 'remove']),
    query: z.string().max(512).optional(),
    offset: z.number().int().min(0).optional(),
    url: bookmarkFields.url.optional(),
    title: bookmarkFields.title.optional(),
    description: bookmarkFields.description.optional(),
    folder: bookmarkFields.folder.optional(),
    favorite: z.boolean().optional(),
  },
  execute: async (input, context) => {
    const owner = currentPersonKey()
    const projectId = await projectIdOfSession(context.sessionId())
    if (!owner || !projectId) return fail('Open a session in a project to use project bookmarks.')
    if (input.action !== 'list' && !input.url) return fail('Specify a bookmark URL.')
    const result = browserLibrary(owner, {
      projectId, collection: 'project', query: input.query, offset: input.offset,
      action: input.action === 'list' ? { kind: 'list' } : input.action === 'remove'
        ? { kind: 'remove', collection: 'project', url: input.url ?? '' }
        : { kind: 'save', collection: 'project', url: input.url ?? '', title: input.title ?? '',
            folder: input.folder ?? '', description: input.description ?? '', favorite: input.favorite ?? false },
    })
    if (input.action === 'list') return ok(JSON.stringify(result))
    browserRegistry().libraryChanged(owner)
    return ok(input.action === 'save' ? 'Bookmark saved.' : 'Bookmark removed.')
  },
})

export const browserStatusAgentTool = browserTool({
  name: 'browser_status',
  description:
    'List the open browser pages and the running dev servers this host discovered as browser targets. '
    + 'Start here: a page you can already drive is faster than opening a new one. It also lists the '
    + 'browser profiles each project has: a project can hold several signed-in identities, and a page '
    + 'opens as one of them.',
  inputFields: {},
  execute: async () => {
    const personKey = currentPersonKey()
    const pages = browserRegistry().list().filter((page) => page.ownerKey === personKey && !page.loginOnly && !page.temporaryId)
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
    const match = (await discoverBrowserTargets()).find((found) => samePort(found.url, input.url))
    const target: BrowserTarget = { kind: 'url', url: input.url }
    if (match?.worktreePath) target.worktreePath = match.worktreePath
    if (match?.branch) target.branch = match.branch
    if (match?.projectRoot) target.projectRoot = match.projectRoot

    const request: BrowserOpenRequest = { target, requestSurface: input.show !== false }
    if (input.preset) request.presetId = input.preset
    if (input.orientation) request.orientation = input.orientation
    if (input.appearance) request.appearance = input.appearance
    if (input.label) request.label = input.label
    const personKey = currentPersonKey()
    request.profileId = profileForOpen(personKey, target.projectRoot, input.profile)

    if (browserRegistry().list().some(page => page.loginOnly && page.ownerKey === personKey)) return fail('Wait for the user to finish signing in before opening a new page.')
    const sessionId = context.sessionId()
    const page = browserRegistry().open(request, personKey, sessionId)
    browserRegistry().noteAgentUse(page.browserPageId, 'browser_open', sessionId)
    if (sessionId) void servedPages().follow(page.browserPageId, page.url, sessionId)
    return ok(`${describePage(page)}\n\nUse browser_snapshot with this browserPageId to see it.`)
  },
})

export const browserCloseAgentTool = browserTool({
  name: 'browser_close',
  description: 'Close a browser page. Do this for pages you opened and no longer need.',
  inputFields: { browserPageId: z.string() },
  execute: async (input, context) => {
    const registry = browserRegistry()
    await registry.assertDrivableBy(input.browserPageId, currentPersonKey(), workspaceToolAuthority())
    registry.assertAgentAccess(input.browserPageId)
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
    const filed = assetId ? await fileCapture(input, assetId, snapshot, context) : null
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
    const attached = await attachEvidence(assetId, target, { page, caption: input.caption, by, actor: actorFor(requireToolPrincipal()) })
    return `Filed on ${attached.attachedTo}.${attached.publishedUrl ? ` Published at ${attached.publishedUrl}` : ''}`
  } catch (error) {
    return `The capture was stored but not filed: ${error instanceof Error ? error.message : String(error)}`
  }
}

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
  deadlineMs: 180_000,
  pageOf: (input) => input.browserPageId,
  execute: async (input, context) => {
    const request: BrowserRecordingStopRequest = { browserPageId: input.browserPageId }
    const target = evidenceTargetFrom(input, context)
    if (target) request.attach = target
    if (input.caption) request.caption = input.caption
    const result = await stopAndFileRecording(browserRecorder(), request, await toolAgentAttribution({ sessionId: context.sessionId(), agentProvider: context.provider }), actorFor(requireToolPrincipal()))
    const { recording } = result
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
  execute: async (input) => {
    const answer: BrowserDialogAnswer = { accept: input.accept }
    if (input.promptText !== undefined) answer.promptText = input.promptText
    await browserRegistry().assertDrivableBy(input.browserPageId, currentPersonKey(), workspaceToolAuthority())
    browserRegistry().assertAgentAccess(input.browserPageId)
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

async function renderSnapshot(
  snapshot: BrowserSnapshot,
): Promise<{ text: string; assetId: string | null; image: AgentToolImage | null }> {
  const lines: string[] = [
    `${snapshot.url} — ${snapshot.title || '(untitled)'}`,
    `viewport ${snapshot.viewport.width}×${snapshot.viewport.height} @${snapshot.viewport.deviceScaleFactor}x `
    + `(${viewportLabel(snapshot.viewport)}, ${snapshot.viewport.orientation}), appearance ${snapshot.appearance}`,
  ]
  lines.push(...snapshotWarnings(snapshot), `visible text: ${snapshot.visibleText || '(none)'}`)
  let assetId: string | null = null
  let image: AgentToolImage | null = null

  if (snapshot.screenshot) {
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
    image = await agentToolImageFromDataUrl(snapshot.screenshot)
    const path = await agentReadablePath(join(dataDir(), 'assets', stored.id))
    lines.push(image ? `screenshot: attached to this result, scaled down; full resolution saved at ${path}` : `screenshot: ${path}  (too large to attach; read this path to look at it)`)
  }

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

function commonCover(elements: BrowserSnapshot['elements']): string | null {
  const counts = new Map<string, number>()
  for (const element of elements) {
    if (element.coveredBy) counts.set(element.coveredBy, (counts.get(element.coveredBy) ?? 0) + 1)
  }
  for (const [cover, count] of counts) if (count * 2 > elements.length) return cover
  return null
}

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

function describeVitals(vitals: BrowserWebVitals): string {
  const parts: string[] = []
  if (vitals.ttfbMs !== undefined) parts.push(`TTFB ${vitals.ttfbMs}ms`)
  if (vitals.fcpMs !== undefined) parts.push(`FCP ${vitals.fcpMs}ms`)
  if (vitals.lcpMs !== undefined) parts.push(`LCP ${vitals.lcpMs}ms`)
  if (vitals.cls !== undefined) parts.push(`CLS ${vitals.cls}`)
  if (vitals.loadMs !== undefined) parts.push(`load ${vitals.loadMs}ms`)
  return parts.join(', ')
}

function samePort(a: string, b: string): boolean {
  try {
    return new URL(a).port === new URL(b).port
  } catch {
    return false
  }
}
