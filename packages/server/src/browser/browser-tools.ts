import { browserActions } from '@solus/contracts/agent-tools'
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

function browserTool<Input>(spec: {
  name: string
  description: string
  inputFields: BrowserToolFields
  schema: z.ZodType<Input>
  requiresApproval?: boolean
  pageOf?: (input: Input) => string | undefined
  usage?: (input: Input) => string
  timeline?: (input: Input) => string | undefined
  observe?: (input: Input) => boolean
  deadlineMs?: (input: Input) => number
  execute: (input: Input, context: AgentToolContext) => Promise<AgentToolResult>
}): AgentTool {
  return {
    name: spec.name,
    description: spec.description,
    inputFields: spec.inputFields,
    requiresApproval: spec.requiresApproval ?? false,
    strictInput: true,
    execute: async (input, context) => {
      let finishAction: ReturnType<BrowserRegistry['beginAgentAction']> | undefined
      try {
        const parsed = spec.schema.parse(input)
        const deadlineMs = spec.deadlineMs?.(parsed) ?? VERB_DEADLINE_MS
        const pageId = spec.pageOf?.(parsed)
        if (pageId !== undefined) {
          await browserRegistry().assertDrivableBy(pageId, currentPersonKey(), workspaceToolAuthority())
          browserRegistry().assertAgentAccess(pageId)
        }
        const execute = async () => {
          const verb = spec.usage?.(parsed)
          const release = pageId ? browserRegistry().beginAgentUse(pageId, verb ?? spec.name, context.sessionId()) : undefined
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            const action = spec.timeline?.(parsed)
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
        if (pageId === undefined || spec.observe?.(parsed)) {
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
  if (dialog) lines.push(`  dialog: ${dialog.type} "${dialog.message}" is open — answer it with browser_act action "dialog"`)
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

function capabilities() {
  return ok(JSON.stringify({
    platform: process.platform,
    nativeBrowser: !!browserWebviewHost(),
    projectBookmarks: currentPersonKey() !== null,
    findInPage: true,
    temporaryTabs: true,
    passkeys: browserWebviewHost()?.platformPasskeys ? 'Configured, requires site and system support' : process.platform === 'win32' && browserWebviewHost() ? 'Requires Windows verification' : 'Unavailable',
  }))
}

const pageId = z.string().min(1)
const tabQuery = z.string().trim().max(512)
const statusSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('overview').optional() }),
  z.strictObject({ action: z.literal('tabs'), query: tabQuery.optional() }),
  z.strictObject({ action: z.literal('capabilities') }),
  z.strictObject({ action: z.literal(['profiles', 'downloads', 'permissions']), browserPageId: pageId }),
])

export const browserStatusAgentTool = browserTool({
  name: 'browser_status',
  description: 'Start here. Omit action for open pages, dev servers, profiles and device presets. '
    + 'Use tabs to search by title or URL, capabilities for host support, or give browserPageId for profiles, downloads or site permissions.',
  inputFields: { action: browserActions.browser_status.optional(), query: tabQuery.optional(), browserPageId: pageId.optional() },
  schema: statusSchema,
  pageOf: input => 'browserPageId' in input ? input.browserPageId : undefined,
  observe: () => true,
  execute: async (input, context) => {
    switch (input.action) {
      case 'tabs': {
        const owner = currentPersonKey()
        const term = input.query?.toLowerCase() ?? ''
        const pages = browserRegistry().list().filter(page => page.ownerKey === owner && !page.temporaryId
          && (page.title + ' ' + page.url).toLowerCase().includes(term))
        return ok(JSON.stringify(pages.map(({ browserPageId, title, url, profileId }) => ({ browserPageId, title, url, profileId }))))
      }
      case 'profiles': {
        const { browserPageId } = input
        const owner = currentPersonKey()
        const page = browserRegistry().get(browserPageId)
        if (!owner || page?.target.kind !== 'url') return fail('Choose a browser page.')
        return ok(JSON.stringify(browserProfiles(owner, page.target.projectRoot)))
      }
      case 'downloads':
        return ok(JSON.stringify(browserRegistry().get(input.browserPageId)?.downloads?.map(
          ({ fileName, sizeBytes, at, downloadId }) => ({ fileName, sizeBytes, at, downloadId })) ?? []))
      case 'permissions':
        return ok(JSON.stringify(browserRegistry().sitePermissions(input.browserPageId)))
      case 'capabilities':
        return capabilities()
    }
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

const bookmarkQuery = { query: z.string().max(512).optional(), offset: z.number().int().min(0).optional() }
const bookmarkOptions = {
  title: bookmarkFields.title.optional(),
  description: bookmarkFields.description.optional(),
  folder: bookmarkFields.folder.optional(),
  favorite: bookmarkFields.favorite.optional(),
}
const manageSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('history'), browserPageId: pageId, query: z.string().trim().min(2).max(256) }),
  z.strictObject({ action: z.literal('bookmarks'), ...bookmarkQuery }),
  z.strictObject({ action: z.literal('save_bookmark'), url: bookmarkFields.url, ...bookmarkOptions }),
  z.strictObject({ action: z.literal('remove_bookmark'), url: bookmarkFields.url }),
])

export const browserManageAgentTool = browserTool({
  name: 'browser_manage',
  description: 'With approval, list or search project bookmarks (query, offset), save or remove one by URL without secrets. '
    + 'Only on user request, search history for an open page’s profile with browserPageId and a narrow query (2–256 characters).',
  requiresApproval: true,
  inputFields: {
    action: browserActions.browser_manage, browserPageId: pageId.optional(), ...bookmarkQuery,
    url: bookmarkFields.url.optional(), ...bookmarkOptions,
  },
  schema: manageSchema,
  pageOf: input => input.action === 'history' ? input.browserPageId : undefined,
  observe: () => true,
  execute: async (input, context) => {
    const owner = currentPersonKey()
    if (input.action === 'history') {
      const page = browserRegistry().get(input.browserPageId)
      if (!owner || page?.target.kind !== 'url') return fail('Choose a browser page.')
      const result = browserLibrary(owner, { action: { kind: 'list' }, collection: 'history',
        query: input.query, projectRoot: page.target.projectRoot, profileId: page.profileId })
      return ok(JSON.stringify(result.items.slice(0, 10)))
    }
    const projectId = await projectIdOfSession(context.sessionId())
    if (!owner || !projectId) return fail('Open a session in a project to use project bookmarks.')
    if (input.action === 'bookmarks') {
      return ok(JSON.stringify(browserLibrary(owner, {
        projectId, collection: 'project', query: input.query, offset: input.offset, action: { kind: 'list' },
      })))
    }
    browserLibrary(owner, {
      projectId, collection: 'project',
      action: input.action === 'remove_bookmark'
        ? { kind: 'remove', collection: 'project', url: input.url }
        : { kind: 'save', collection: 'project', url: input.url, title: input.title ?? '',
            folder: input.folder ?? '', description: input.description ?? '', favorite: input.favorite ?? false },
    })
    browserRegistry().libraryChanged(owner)
    return ok(input.action === 'save_bookmark' ? 'Bookmark saved.' : 'Bookmark removed.')
  },
})

const presetFields = {
  preset: z.string().optional().describe('Device preset id from browser_status.'),
  orientation: z.enum(['portrait', 'landscape']).optional(),
}
const appearance = z.enum(['system', 'light', 'dark'])
const address = z.string().min(1)
const openFields = {
  url: address,
  ...presetFields,
  appearance: appearance.optional(),
  label: z.string().optional(),
  show: z.boolean().optional().describe('Show the new page in the user’s browser pane. Default true, false for background checks.'),
  profile: z.string().optional().describe('Profile id from browser_status for a particular signed-in identity.'),
}
const sizeFields = { width: z.number().optional(), height: z.number().optional(), touch: z.boolean().optional() }
const navigation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('open'), ...openFields }),
  z.strictObject({ action: z.literal('goto'), browserPageId: pageId, url: address }),
  z.strictObject({ action: z.literal(['back', 'forward', 'reload', 'close']), browserPageId: pageId }),
  z.strictObject({ action: z.literal('appearance'), browserPageId: pageId, appearance }),
  z.strictObject({ action: z.literal('resize'), browserPageId: pageId, ...presetFields, ...sizeFields })
    .refine(i => i.preset ? i.width === undefined && i.height === undefined && i.touch === undefined
      : i.width !== undefined && i.height !== undefined && !i.orientation, 'Use preset with optional orientation, or width and height with optional touch.'),
])

export const browserNavigateAgentTool = browserTool({
  name: 'browser_navigate',
  description: 'Open a new page with action "open" and url. All other actions require browserPageId. '
    + 'Use goto with url, back, forward or reload to navigate and wait briefly for a stable page. '
    + 'Resize by preset and optional orientation or by width and height in CSS pixels with optional touch. '
    + 'Use appearance for light, dark or system. Close pages you opened when finished.',
  inputFields: {
    action: browserActions.browser_navigate, browserPageId: pageId.optional(), ...openFields, url: address.optional(), ...sizeFields,
  },
  schema: navigation,
  pageOf: input => input.action === 'open' || input.action === 'close' ? undefined : input.browserPageId,
  usage: input => input.action === 'resize' ? 'browser_resize' : input.action === 'appearance' ? 'browser_set_appearance' : 'browser_navigate',
  timeline: input => ['goto', 'back', 'forward', 'reload'].includes(input.action) ? 'navigate' : undefined,
  execute: async (input, context) => {
    if (input.action === 'open') return openPage(input, context)
    if (input.action === 'close') return closePage(input.browserPageId, context)
    if (input.action === 'resize') {
      const request = viewportRequestFrom(input)
      if (!request) return fail('Resize needs either a preset, or both width and height.')
      await browserRegistry().setViewport(input.browserPageId, request)
      const page = browserRegistry().get(input.browserPageId)
      return ok(page ? describePage(page, context.sessionId()) : `Resized ${input.browserPageId}.`)
    }
    if (input.action === 'appearance') {
      await browserRegistry().setAppearance(input.browserPageId, input.appearance)
      return ok(`${input.browserPageId} is now rendering as ${input.appearance}.`)
    }
    await browserRegistry().navigate(
      input.browserPageId,
      input.action === 'goto' ? { kind: 'goto', url: input.url } : { kind: input.action },
    )
    return ok(describeSettle(input.browserPageId, input.action, await browserRegistry().settle(input.browserPageId)))
  },
})

async function openPage(input: z.output<z.ZodObject<typeof openFields>>, context: AgentToolContext) {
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
}

// Closing must see the previous agent's use before announcing any use by this session.
async function closePage(browserPageId: string, context: AgentToolContext) {
  const registry = browserRegistry()
  await registry.assertDrivableBy(browserPageId, currentPersonKey(), workspaceToolAuthority())
  registry.assertAgentAccess(browserPageId)
  const user = registry.get(browserPageId)?.agentUse?.sessionId
  const own = !user || user === context.sessionId()
  const result = await registry.agentAction(browserPageId, context.sessionId(), () =>
    registry.close(browserPageId, { force: own }))
  if (!result.closed) {
    return fail(`Another session is ${result.agentUse.verb} on ${browserPageId} right now. Leave it open.`)
  }
  return ok(`Closed ${browserPageId}.`)
}

const snapshotFields = {
  browserPageId: pageId,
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
}

export const browserSnapshotAgentTool = browserTool({
  name: 'browser_snapshot',
  description:
    'Read page text, element refs, source locations, coverage, console and network problems, and Web Vitals. '
    + 'By default this skips screen capture. For visual UI checks, use includeImage: true. '
    + 'If the page is loading or changed during capture, use browser_act action "wait" and take another snapshot. '
    + 'Use save: true for durable evidence. Attaching to an issue or pull request implies save.',
  inputFields: snapshotFields,
  schema: z.strictObject(snapshotFields),
  observe: () => true,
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

const recordingFields = {
  browserPageId: pageId,
  attach_to_issue_id: z.string().optional().describe(
    'File the recording as a comment on this issue. It plays inline in Solus and stays local.',
  ),
  attach_to_pr_number: z.number().optional().describe(
    'File the recording as a comment on this pull request. The video is uploaded to GitHub first, '
    + 'because a pull request cannot play a Solus-local asset.',
  ),
  caption: z.string().optional().describe('What the recording shows. Defaults to the page and its viewport.'),
}
export const browserRecordAgentTool = browserTool({
  name: 'browser_record',
  description: 'Start or stop an MP4 recording on this page. Drive it normally. Stops automatically at 5 minutes or 50 MiB. '
    + 'Stop saves and shows the recording. Only on stop, optionally attach to an issue or pull request for longer retention than one day.',
  inputFields: { action: browserActions.browser_record, ...recordingFields },
  schema: z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('start'), browserPageId: pageId }),
    z.strictObject({ action: z.literal('stop'), ...recordingFields }),
  ]),
  deadlineMs: input => input.action === 'stop' ? 180_000 : VERB_DEADLINE_MS,
  pageOf: input => input.browserPageId,
  usage: input => `browser_record_${input.action}`,
  observe: input => input.action === 'stop' && !browserRegistry().get(input.browserPageId),
  execute: async (input, context) => {
    if (input.action === 'start') {
      const state = await browserRecorder().start(input.browserPageId, 'agent', context.sessionId())
      return ok(`Recording ${input.browserPageId} since ${new Date(state.startedAt).toISOString()}. `
        + `The recording limit is 50 MiB (maxSizeBytes: ${MAX_VIDEO_UPLOAD_BYTES}). `
        + 'Call browser_record with action "stop" to save the captured video.')
    }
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
  browserPageId: pageId,
  action: browserActions.browser_act,
  backwards: z.boolean().optional(),
  accept: z.boolean().optional(),
  promptText: z.string().optional(),
  selector: z.string().optional(),
  urlIncludes: z.string().optional(),
  expression: z.string().optional(),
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
  timeoutMs: z.number().int().positive().max(WAIT_DEADLINE_MS).optional(),
}

const { button, clickCount, clear, modifiers, deltaX, deltaY, x, y } = actionFields
const timeoutMs = z.number().int().positive().max(VERB_DEADLINE_MS).optional()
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
  z.strictObject({ kind: z.literal('find'), text: text.min(1).max(512), backwards: actionFields.backwards }),
  z.strictObject({ kind: z.literal('dialog'), accept: z.boolean(), promptText: actionFields.promptText }),
  z.strictObject({
    kind: z.literal('wait'), text: actionFields.text, selector: actionFields.selector,
    urlIncludes: actionFields.urlIncludes, expression: actionFields.expression, timeoutMs: actionFields.timeoutMs,
  }),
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

const actionSchema = z.strictObject(actionFields).transform(({ browserPageId, action, locator, toLocator, ...args }, ctx) => {
  if ((locator && args.ref) || (toLocator && args.toRef)) {
    ctx.addIssue({ code: 'custom', message: 'Use either ref or locator for each target.' })
    return z.NEVER
  }
  if (locator) args.ref = `locator=${locator}`
  if (toLocator) args.toRef = `locator=${toLocator}`
  const parsed = browserAction.safeParse({ kind: action, ...args })
  if (!parsed.success) {
    ctx.addIssue({ code: 'custom', message: `Invalid arguments for ${action}: ${z.prettifyError(parsed.error)}` })
    return z.NEVER
  }
  return { browserPageId, op: parsed.data }
})

export const browserActAgentTool = browserTool({
  name: 'browser_act',
  description:
    'Use ref from the latest browser_snapshot, or a Playwright locator. Click and hover also accept x and y together. '
    + 'Click accepts button and clickCount (1–3). Type text into the target or focused field, clear=true to replace. '
    + 'Press key with optional modifiers. Scroll the page or target by deltaX (right) and/or deltaY (down) in pixels. '
    + 'Select values or labels in a native select. Drag to toRef or toLocator. Targeted actions default to 15000 ms. '
    + 'Upload paths to a file input (relative to your working directory or absolute). For an open picker omit the target '
    + 'and give absolute paths on this host, or [] to cancel. Find text with optional backwards. '
    + 'Wait for all supplied conditions (text, CSS selector, urlIncludes, truthy expression), default 5000 ms. '
    + 'Text can also be in a visible iframe. The other conditions apply to the top page. '
    + 'Dialog requires accept and optional promptText, for the current or next dialog. Set it before triggering a headless dialog.',
  inputFields: actionFields,
  schema: actionSchema,
  pageOf: input => input.browserPageId,
  usage: ({ op }) => op.kind === 'wait' ? 'browser_wait_for' : op.kind,
  timeline: ({ op }) => op.kind === 'wait' ? undefined : op.kind,
  observe: ({ op }) => op.kind === 'wait' && op.expression === undefined,
  deadlineMs: ({ op }) => op.kind === 'wait' ? WAIT_DEADLINE_MS : VERB_DEADLINE_MS,
  execute: async ({ browserPageId, op }, context) => {
    if (op.kind === 'wait') return waitForPage(browserPageId, op)
    if (op.kind === 'dialog') return answerDialog(browserPageId, op)
    if (op.kind === 'find') return interact(browserPageId, findInBrowser(op.text, op.backwards))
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

const evaluateFields = { browserPageId: pageId, expression: z.string().describe('A JavaScript expression, not a statement list.') }

export const browserEvaluateAgentTool = browserTool({
  name: 'browser_evaluate',
  description:
    'Evaluate a JavaScript expression inside a browser page and return its JSON value. Use it to read '
    + 'computed styles, element counts, or app state that a screenshot cannot show.',
  inputFields: evaluateFields,
  schema: z.strictObject(evaluateFields),
  pageOf: (input) => input.browserPageId,
  execute: async (input) => interact(input.browserPageId, { kind: 'evaluate', expression: input.expression }),
})

type BrowserAction = z.output<typeof browserAction>

async function waitForPage(browserPageId: string, input: Extract<BrowserAction, { kind: 'wait' }>) {
  const conditions: Parameters<typeof waitConditionExpression>[0] = {}
  if (input.text !== undefined) conditions.text = input.text
  if (input.selector !== undefined) conditions.selector = input.selector
  if (input.urlIncludes !== undefined) conditions.urlIncludes = input.urlIncludes
  if (input.expression !== undefined) conditions.expression = input.expression
  const named = Object.entries(conditions).map(([name, value]) => `${name} ${JSON.stringify(value)}`)
  if (!named.length) return fail('Wait needs text, selector, urlIncludes, or expression.')
  const op: BrowserInteractOp = { kind: 'waitFor', expression: waitConditionExpression(conditions) }
  if (input.text) {
    const { text: _, ...rest } = conditions
    op.frames = { text: input.text, expression: `!!(${waitConditionExpression(rest) || 'true'})` }
  }
  if (input.timeoutMs !== undefined) op.timeoutMs = input.timeoutMs
  const result = await browserRegistry().interact(browserPageId, op)
  if (!result.ok && result.message?.startsWith('Timed out')) {
    return fail(`Timed out after ${op.timeoutMs ?? 5000}ms waiting for ${named.join(', ')}.`)
  }
  return toolResult(result)
}

async function answerDialog(browserPageId: string, input: Extract<BrowserAction, { kind: 'dialog' }>) {
  const answer: BrowserDialogAnswer = { accept: input.accept }
  if (input.promptText !== undefined) answer.promptText = input.promptText
  const answered = await browserRegistry().answerDialog(browserPageId, answer)
  const verb = input.accept ? 'Accepted' : 'Dismissed'
  return ok(answered
    ? `${verb} the ${answered.type} dialog "${answered.message}".`
    : `No dialog is open. The next dialog on ${browserPageId} will be ${input.accept ? 'accepted' : 'dismissed'}.`)
}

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
      + 'wait for the page with browser_act action "wait" and take the snapshot again.')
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
    lines.push('If the app is still starting, wait for what you expect with browser_act action "wait" before you take a snapshot.')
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
