import { browserActionName } from '@solus/contracts/agent-tools'
import { bookmarkFields, findInBrowser } from '@solus/contracts/browser-library'
import { projectIdOfSession } from '../execution/agents/tools/project-catalog'
import { browserLibrary } from './browser-library'
import { browserWebviewHost } from './surface-driver'
import { MAX_VIDEO_UPLOAD_BYTES } from '@solus/contracts/media-types'
import { toolAgentAttribution } from '../execution/agents/tools/agent-attribution'
import { statSync } from 'node:fs'
import { isAbsolute, resolve } from 'path'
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
import {
  agentToolImage,
  MAX_AGENT_TOOL_IMAGE_BYTES,
  MAX_AGENT_TOOL_IMAGE_EDGE,
  type AgentTool,
  type AgentToolContext,
  type AgentToolResult,
} from '../execution/agents/tools/agent-tool'
import { downscalePng } from '../execution/agents/tools/bounded-png'
import { createLogger } from '../logger'
import { resolveHomePath } from '../platform/paths'
import { rasterImageMimeOf, writeAssetBytes } from '../data/assets/assets'
import { storedAssetPath } from '../data/assets/asset-paths'
import { agentReadablePath } from '../data/assets/attachment-store'
import { actorFor } from '../admission/actor'
import { requireToolPrincipal, workspaceToolAuthority } from '../admission/workspace-tool-authority'
import { attachEvidence, stopAndFileRecording } from './browser-evidence'
import { browserRecorder } from './browser-recorder'
import { browserProfiles, profileForOpen } from './browser-profiles'
import { browserRegistry, type BrowserRegistry, type BrowserSettleResult } from './browser-registry'
import { browserCaptureChatRef } from './capture-attachment'
import type { BrowserDialogAnswer } from './surface-driver'
import { waitConditionExpression } from './page-script'
import { discoverBrowserTargets } from './target-scanner'
import { servedPages } from './served-pages'
import { budgetSnapshotText } from './snapshot-budget'
import { snapshotDiagnostics } from './snapshot-diagnostics'
import { renderSnapshotTree } from './snapshot-tree'
import { currentPersonKey } from '../connection-credentials/acting-scope'


const log = createLogger('browser', 'browser-tools.ts')

const PRESET_IDS = DEVICE_PRESETS.map((preset) => preset.id).join(', ')

type BrowserToolFields = NonNullable<AgentTool['inputFields']>

const VERB_DEADLINE_MS = 30_000
const WAIT_DEADLINE_MS = 90_000

const OBSERVATIONS = new Set(['browser_snapshot', 'browser_history', 'browser_profiles', 'browser_downloads', 'browser_permissions'])

function browserTool<Fields extends BrowserToolFields>(spec: {
  name: string
  description: string
  inputFields: Fields
  deadlineMs?: number
  requiresApproval?: boolean
  strictInput?: boolean
  verbOf?: (input: z.output<z.ZodObject<Fields>>) => string
  pageOf?: (input: z.output<z.ZodObject<Fields>>) => string
  execute: (
    input: z.output<z.ZodObject<Fields>>,
    context: AgentToolContext,
  ) => Promise<AgentToolResult>
}): AgentTool {
  const deadlineMs = spec.deadlineMs ?? VERB_DEADLINE_MS
  const inputSchema = spec.strictInput ? z.strictObject(spec.inputFields) : z.object(spec.inputFields)
  return {
    name: spec.name,
    description: spec.description,
    inputFields: spec.inputFields,
    requiresApproval: spec.requiresApproval ?? false,
    strictInput: spec.strictInput ?? false,
    execute: async (input, context) => {
      let finishAction: ReturnType<BrowserRegistry['beginAgentAction']> | undefined
      try {
        const parsed = inputSchema.parse(input)
        const pageId = spec.pageOf?.(parsed)
        if (pageId !== undefined) {
          await browserRegistry().assertDrivableBy(pageId, currentPersonKey(), workspaceToolAuthority())
          browserRegistry().assertAgentAccess(pageId)
        }
        const execute = async () => {
          const verb = spec.verbOf?.(parsed)
          const release = pageId ? browserRegistry().beginAgentUse(pageId, verb ?? spec.name, context.sessionId()) : undefined
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            const action = spec.name === 'browser_navigate' ? 'navigate' : verb
            if (pageId && action) finishAction = browserRegistry().beginAgentAction(pageId, action, context.abortSignal)
            const result = await Promise.race([
              spec.execute(parsed, context),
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
            finishAction?.(result.ok ? 'succeeded' : 'failed')
            return result
          } finally {
            clearTimeout(timer)
            release?.()
          }
        }
        const observe = OBSERVATIONS.has(spec.name) || (spec.name === 'browser_wait_for' && !('expression' in parsed))
        if (pageId === undefined || observe || (spec.name === 'browser_record_stop' && !browserRegistry().get(pageId))) {
          return await execute()
        }
        return await browserRegistry().agentAction(pageId, context.sessionId(), execute)
      } catch (err) {
        finishAction?.(err instanceof Error && err.name === 'AbortError' ? 'interrupted' : 'failed')
        return { ok: false, text: err instanceof Error ? err.message : String(err) }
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

function describeControl(page: BrowserPage, sessionId?: string): string[] {
  const controller = page.control?.controller
  const owner = page.openedBySessionId && page.openedBySessionId !== sessionId
    ? 'another agent session'
    : controller === 'agent' ? 'this session' : 'unclaimed'
  const control = controller === 'another-viewer' ? 'human' : controller === 'changing' ? 'changing' : owner
  const lines = [`  control: ${control} (generation ${page.control?.generation ?? 0})`]
  if (control === 'human' || control === 'changing' || owner === 'another agent session') {
    lines.push('  Observe only. Take a new snapshot after control changes.')
  }
  return lines
}

function describePage(page: BrowserPage, sessionId?: string): string {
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
  lines.push(...describeControl(page, sessionId))
  if (page.problem) lines.push(`  problem: ${page.problem.kind} — ${page.problem.message}`)
  const dialog = browserRegistry().openDialog(page.browserPageId)
  if (dialog) lines.push(`  dialog: ${dialog.type} "${dialog.message}" is open — answer it with browser_dialog`)
  if (page.fileChooser) lines.push(`  file chooser: open — use browser_act with action "upload" and absolute paths, or paths: [] to cancel`)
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
  description: 'Find an open browser tab by title or address. Private tabs are excluded.',
  inputFields: { query: z.string().trim().max(512).optional() },
  execute: async ({ query }) => {
    const owner = currentPersonKey()
    const term = query?.toLowerCase() ?? ''
    const pages = browserRegistry().list().filter(page => page.ownerKey === owner && !page.temporaryId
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
  execute: async (_input, context) => {
    const personKey = currentPersonKey()
    const pages = browserRegistry().list().filter((page) => page.ownerKey === personKey && !page.temporaryId)
    const targets = await discoverBrowserTargets()
    return ok([
      pages.length
        ? `Open browser pages:\n${pages.map(page => describePage(page, context.sessionId())).join('\n')}`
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

    const sessionId = context.sessionId()
    const page = browserRegistry().open(request, personKey, sessionId)
    browserRegistry().noteAgentUse(page.browserPageId, 'browser_open', sessionId)
    if (sessionId) void servedPages().follow(page.browserPageId, page.url, sessionId)
    return ok(`${describePage(page, sessionId)}\n\nUse browser_snapshot with this browserPageId to see it.`)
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
    const result = await registry.agentAction(input.browserPageId, context.sessionId(), () =>
      registry.close(input.browserPageId, { force: own }))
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
  execute: async (input, context) => {
    const request = viewportRequestFrom(input)
    if (!request) return fail('browser_resize needs either a preset, or both width and height.')
    await browserRegistry().setViewport(input.browserPageId, request)
    const page = browserRegistry().get(input.browserPageId)
    return ok(page ? describePage(page, context.sessionId()) : `Resized ${input.browserPageId}.`)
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
    'Read page text, element refs, source locations, coverage, console and network problems, and Web Vitals. '
    + 'By default this skips screen capture. For visual UI checks, use includeImage: true. '
    + 'If the page is loading or changed during capture, use browser_wait_for and take another snapshot. '
    + 'Use save: true for durable evidence. Attaching to an issue or pull request implies save.',
  inputFields: {
    browserPageId: z.string(),
    includeImage: z.boolean().optional().describe('Return a size-limited image with the page details. Default false.'),
    save: z.boolean().optional().describe(
      'Save the full PNG on the host and show a card in the conversation. Return only the path unless includeImage is true. Default false.',
    ),
    maxElements: z.number().int().positive().optional().describe('Limit the number of referenced nodes in the tree.'),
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
    const target = evidenceTargetFrom(input, context)
    const save = input.save === true || target !== null
    const options: BrowserSnapshotOptions = { screenshot: save || input.includeImage === true }
    if (input.maxElements !== undefined) options.maxElements = input.maxElements
    const snapshot = await browserRegistry().snapshot(input.browserPageId, options, 'agent')
    if (!options.screenshot) return ok(renderSnapshot(snapshot, input.maxElements))

    const prefix = 'data:image/png;base64,'
    if (!snapshot.screenshot?.startsWith(prefix)) return fail('The browser did not return the requested PNG.')
    const png = Buffer.from(snapshot.screenshot.slice(prefix.length), 'base64')
    if (rasterImageMimeOf(png) !== 'image/png') return fail('The browser returned an invalid PNG.')
    const lines: string[] = []
    if (save) {
      const startedAt = Date.now()
      const { id: assetId } = await writeAssetBytes(png, 'png')
      log.debug('browser_snapshot_stage', {
        browserPageId: snapshot.browserPageId,
        stage: 'asset',
        detail: assetId,
        ms: Date.now() - startedAt,
      })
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
      const path = await agentReadablePath(storedAssetPath(assetId))
      lines.push(input.includeImage ? `screenshotPath: ${path}` : path)
      if (target) lines.push(await fileCapture(target, input.caption, assetId, snapshot, context))
      if (!input.includeImage) return ok(lines.join('\n'))
    }
    const maxEdge = png.byteLength > MAX_AGENT_TOOL_IMAGE_BYTES ? 1080 : MAX_AGENT_TOOL_IMAGE_EDGE
    const image = agentToolImage(await downscalePng(png, maxEdge))
    if (!image) {
      lines.push(save
        ? 'The image was too large to include. Read the saved PNG on the host.'
        : 'The image was too large to include. Try a smaller viewport or use save: true.')
    }
    const result = ok(renderSnapshot(snapshot, input.maxElements, lines))
    if (image) result.images = [image]
    return result
  },
})

async function fileCapture(
  target: BrowserEvidenceTarget,
  caption: string | undefined,
  assetId: string,
  snapshot: BrowserSnapshot,
  context: AgentToolContext,
): Promise<string> {
  const page = browserRegistry().get(snapshot.browserPageId)
  if (!page) return 'The browser page closed before the capture could be filed.'
  try {
    const by = await toolAgentAttribution({ sessionId: context.sessionId(), agentProvider: context.provider })
    const attached = await attachEvidence(assetId, target, { page, caption, by, actor: actorFor(requireToolPrincipal()) })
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
    + 'from browser_snapshot with includeImage: true is enough for layout. Clicks and key presses show on the recording. Drive '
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

const snapshotRef = z.string().regex(/^(?:aria-ref=)?[\w-]+$/, 'Use a ref from browser_snapshot.')
const locator = z.string().trim().min(1).max(4096)
const actionFields = {
  ref: snapshotRef.optional(),
  toRef: snapshotRef.optional(),
  locator: locator.optional(),
  toLocator: locator.optional(),
  x: z.number().nonnegative().optional(),
  y: z.number().nonnegative().optional(),
  button: z.enum(['left', 'middle', 'right']).optional(),
  clickCount: z.literal([1, 2, 3]).optional(),
  text: z.string().optional(),
  clear: z.boolean().optional(),
  key: z.string().min(1).optional(),
  modifiers: z.array(z.enum(['Alt', 'Control', 'ControlOrMeta', 'Meta', 'Shift'])).optional(),
  deltaX: z.number().optional(),
  deltaY: z.number().optional(),
  values: z.array(z.string()).min(1).optional(),
  paths: z.array(z.string().min(1)).optional(),
  timeoutMs: z.number().int().positive().max(VERB_DEADLINE_MS).optional(),
}

const { button, clickCount, clear, modifiers, deltaX, deltaY, timeoutMs, x, y } = actionFields
const key = actionFields.key.unwrap()
const text = actionFields.text.unwrap()
const values = actionFields.values.unwrap()
const paths = actionFields.paths.unwrap()
const target = { ref: z.string().optional(), timeoutMs }
const pointer = { ...target, x, y }
function singleTarget(input: { ref?: string; x?: number; y?: number }): boolean {
  return input.ref ? input.x === undefined && input.y === undefined : input.x !== undefined && input.y !== undefined
}
const targetHint = 'Choose one ref, one locator, or both x and y.'
const browserAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('click'), ...pointer, button, clickCount }).refine(singleTarget, targetHint),
  z.strictObject({ kind: z.literal('hover'), ...pointer }).refine(singleTarget, targetHint),
  z.strictObject({ kind: z.literal('type'), ...target, text, clear }),
  z.strictObject({ kind: z.literal('press'), key, modifiers }),
  z.strictObject({ kind: z.literal('scroll'), ...target, deltaX, deltaY })
    .refine(op => op.deltaX !== undefined || op.deltaY !== undefined, 'Give deltaX or deltaY.'),
  z.strictObject({ kind: z.literal('select'), ref: z.string(), values, timeoutMs }),
  z.strictObject({ kind: z.literal('drag'), ref: z.string(), toRef: z.string(), timeoutMs }),
  z.strictObject({ kind: z.literal('upload'), ...target, paths })
    .refine(op => !op.ref || op.paths.length > 0, 'Give files for the target, or omit the target to cancel a picker.'),
])

export const browserActAgentTool = browserTool({
  name: 'browser_act',
  description:
    'Use ref from the latest browser_snapshot, or a Playwright locator. Click and hover also accept x and y together. '
    + 'Click accepts button and clickCount (1–3). Type text into the target or focused field, clear=true to replace. '
    + 'Press key with optional modifiers. Scroll the page or target by deltaX (right) and/or deltaY (down) in pixels. '
    + 'Select values or labels in a native select. Drag to toRef or toLocator. Targeted actions default to 15000 ms. '
    + 'Upload paths to a file input (relative to your working directory or absolute). For an open picker omit the target '
    + 'and give absolute paths on this host, or [] to cancel.',
  inputFields: {
    browserPageId: z.string().min(1),
    action: browserActionName,
    ...actionFields,
  },
  strictInput: true,
  pageOf: input => input.browserPageId,
  verbOf: input => input.action,
  execute: async ({ browserPageId, action, ...fields }, context) => {
    const { locator, toLocator, ...args } = fields
    if ((locator && args.ref) || (toLocator && args.toRef)) return fail('Use either ref or locator for each target.')
    if (locator) args.ref = `locator=${locator}`
    if (toLocator) args.toRef = `locator=${toLocator}`
    const parsed = browserAction.safeParse({ kind: action, ...args })
    if (!parsed.success) return fail(`Invalid arguments for ${action}: ${z.prettifyError(parsed.error)}`)
    const op = parsed.data
    if (op.kind === 'scroll') return interact(browserPageId, { ...op, deltaY: op.deltaY ?? 0 })
    if (op.kind !== 'upload') return interact(browserPageId, op)
    if (!op.ref && op.paths.some(path => !isAbsolute(path))) return fail('Give absolute host paths to the open file picker.')
    const paths = op.paths.map((path) => {
      const expanded = resolveHomePath(path)
      return isAbsolute(expanded) ? expanded : resolve(resolveHomePath(context.cwd), expanded)
    })
    const missing = paths.filter((path) => !isFile(path))
    if (missing.length) return fail(`These are not files on this host: ${missing.join(', ')}`)
    await browserRegistry().setInputFiles(browserPageId, op.ref, paths, op.timeoutMs)
    if (!paths.length) return ok('Cancelled the file picker.')
    return ok(`Gave ${paths.length === 1 ? paths[0] : `${paths.length} files`} to the file input.`)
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
  pageOf: (input) => input.browserPageId,
  execute: async (input) => {
    const answer: BrowserDialogAnswer = { accept: input.accept }
    if (input.promptText !== undefined) answer.promptText = input.promptText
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

function renderSnapshot(snapshot: BrowserSnapshot, maxElements?: number, evidence: string[] = []): string {
  const details = [
    `browserPageId: ${snapshot.browserPageId}`,
    `viewport ${snapshot.viewport.width}×${snapshot.viewport.height} @${snapshot.viewport.deviceScaleFactor}x `
    + `(${viewportLabel(snapshot.viewport)}, ${snapshot.viewport.orientation}), appearance ${snapshot.appearance}`,
    ...snapshotWarnings(snapshot),
    ...evidence,
  ]
  const vitals = snapshot.vitals ? describeVitals(snapshot.vitals) : ''
  if (vitals) details.push(`web vitals: ${vitals}`)
  return budgetSnapshotText({
    url: snapshot.url,
    title: snapshot.title || '(untitled)',
    details,
    tree: renderSnapshotTree(snapshot, maxElements),
    visibleText: snapshot.visibleText || '(none)',
    ...snapshotDiagnostics(snapshot),
    timeline: (snapshot.actionTimeline ?? []).map(event => {
      const duration = event.completedAt === undefined ? '' : ` (${event.completedAt - event.startedAt}ms)`
      const error = event.error ? ` — ${event.error}` : ''
      return `  ${event.startedAt} ${event.action} ${event.status}${duration}${error}`
    }),
  })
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
