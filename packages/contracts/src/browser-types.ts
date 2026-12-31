
export interface DevicePreset {
  id: string
  label: string
  width: number
  height: number
  deviceScaleFactor: number
  hasTouch: boolean
  userAgent?: string
  group: 'phone' | 'tablet' | 'desktop'
}

const IOS_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const IPAD_USER_AGENT =
  'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const ANDROID_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

export const DEVICE_PRESETS: readonly DevicePreset[] = [
  {
    id: 'iphone-se',
    label: 'iPhone SE',
    width: 375,
    height: 667,
    deviceScaleFactor: 2,
    hasTouch: true,
    userAgent: IOS_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'iphone-12-pro',
    label: 'iPhone 12 Pro',
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    hasTouch: true,
    userAgent: IOS_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'iphone-15',
    label: 'iPhone 15',
    width: 393,
    height: 852,
    deviceScaleFactor: 3,
    hasTouch: true,
    userAgent: IOS_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'iphone-15-pro-max',
    label: 'iPhone 15 Pro Max',
    width: 430,
    height: 932,
    deviceScaleFactor: 3,
    hasTouch: true,
    userAgent: IOS_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'pixel-8',
    label: 'Pixel 8',
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    hasTouch: true,
    userAgent: ANDROID_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'galaxy-s20-ultra',
    label: 'Galaxy S20 Ultra',
    width: 412,
    height: 915,
    deviceScaleFactor: 3.5,
    hasTouch: true,
    userAgent: ANDROID_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'galaxy-z-fold-5',
    label: 'Galaxy Z Fold 5',
    width: 344,
    height: 882,
    deviceScaleFactor: 2.625,
    hasTouch: true,
    userAgent: ANDROID_USER_AGENT,
    group: 'phone',
  },
  {
    id: 'ipad-mini',
    label: 'iPad mini',
    width: 744,
    height: 1133,
    deviceScaleFactor: 2,
    hasTouch: true,
    userAgent: IPAD_USER_AGENT,
    group: 'tablet',
  },
  {
    id: 'ipad-air',
    label: 'iPad Air',
    width: 820,
    height: 1180,
    deviceScaleFactor: 2,
    hasTouch: true,
    userAgent: IPAD_USER_AGENT,
    group: 'tablet',
  },
  {
    id: 'ipad-pro-11',
    label: 'iPad Pro 11"',
    width: 834,
    height: 1194,
    deviceScaleFactor: 2,
    hasTouch: true,
    userAgent: IPAD_USER_AGENT,
    group: 'tablet',
  },
  {
    id: 'surface-pro-7',
    label: 'Surface Pro 7',
    width: 912,
    height: 1368,
    deviceScaleFactor: 2,
    hasTouch: true,
    group: 'tablet',
  },
  {
    id: 'small-laptop',
    label: 'Small laptop',
    width: 1280,
    height: 800,
    deviceScaleFactor: 2,
    hasTouch: false,
    group: 'desktop',
  },
  {
    id: 'laptop',
    label: 'Laptop',
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    hasTouch: false,
    group: 'desktop',
  },
  {
    id: 'macbook-pro-15',
    label: 'MacBook Pro 15"',
    width: 1512,
    height: 982,
    deviceScaleFactor: 2,
    hasTouch: false,
    group: 'desktop',
  },
  {
    id: 'desktop',
    label: 'Desktop',
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    hasTouch: false,
    group: 'desktop',
  },
  {
    id: 'desktop-large',
    label: 'Large desktop',
    width: 2560,
    height: 1440,
    deviceScaleFactor: 1,
    hasTouch: false,
    group: 'desktop',
  },
]

export function presetById(id: string): DevicePreset | undefined {
  return DEVICE_PRESETS.find((preset) => preset.id === id)
}

export type BrowserOrientation = 'portrait' | 'landscape'

export type BrowserAppearance = 'system' | 'light' | 'dark'

export type BrowserViewportMode = 'preset' | 'custom' | 'fill'

export const BROWSER_MIN_DIMENSION = 120
export const BROWSER_MAX_DIMENSION = 3840

export function clampDimension(value: number): number {
  if (!Number.isFinite(value)) return BROWSER_MIN_DIMENSION
  return Math.min(BROWSER_MAX_DIMENSION, Math.max(BROWSER_MIN_DIMENSION, Math.round(value)))
}

export interface BrowserViewport {
  mode: BrowserViewportMode
  presetId?: string
  orientation: BrowserOrientation
  width: number
  height: number
  deviceScaleFactor: number
  hasTouch: boolean
}

export type BrowserViewportRequest =
  | { mode: 'preset'; presetId: string; orientation?: BrowserOrientation }
  | { mode: 'custom'; width: number; height: number; hasTouch?: boolean }
  | { mode: 'fill'; width: number; height: number }

export function viewportFor(
  preset: DevicePreset,
  orientation: BrowserOrientation,
): BrowserViewport {
  const rotated = orientation === 'landscape'
  return {
    mode: 'preset',
    presetId: preset.id,
    orientation,
    width: rotated ? preset.height : preset.width,
    height: rotated ? preset.width : preset.height,
    deviceScaleFactor: preset.deviceScaleFactor,
    hasTouch: preset.hasTouch,
  }
}

export function resolveViewport(request: BrowserViewportRequest): BrowserViewport {
  if (request.mode === 'preset') {
    const preset = presetById(request.presetId)
    if (!preset) throw new Error(`Unknown device preset: ${request.presetId}`)
    return viewportFor(preset, request.orientation ?? 'portrait')
  }
  const width = clampDimension(request.width)
  const height = clampDimension(request.height)
  return {
    mode: request.mode,
    orientation: width > height ? 'landscape' : 'portrait',
    width,
    height,
    deviceScaleFactor: BROWSER_RENDER_SCALE,
    hasTouch: request.mode === 'custom' ? (request.hasTouch ?? false) : false,
  }
}

export const BROWSER_RENDER_SCALE = 2

export function defaultViewport(): BrowserViewport {
  return resolveViewport({ mode: 'fill', width: 1280, height: 800 })
}

export function viewportLabel(viewport: BrowserViewport): string {
  if (viewport.mode === 'fill') return 'Fill pane'
  if (viewport.mode === 'custom') return 'Custom'
  const preset = viewport.presetId ? presetById(viewport.presetId) : undefined
  return preset?.label ?? viewport.presetId ?? 'Custom'
}

export type BrowserTarget =
  | { kind: 'url'; url: string; worktreePath?: string; branch?: string; projectRoot?: string }
  | { kind: 'device'; deviceId: string; platform: 'ios' | 'android' }

export type BrowserHostKind = 'webview' | 'headless' | 'none'

export type BrowserLoadState = 'idle' | 'loading' | 'ready' | 'failed'

export interface BrowserConsoleEntry {
  at: number
  level: 'log' | 'info' | 'warn' | 'error' | 'debug'
  text: string
  source?: string
}

export interface BrowserNetworkEntry {
  at: number
  method: string
  url: string
  status: number
  failure?: string
}

export const BROWSER_RING_LIMIT = 200

export type SiteDecision = 'ask' | 'block' | 'allow'
export interface SitePermissions {
  origin: string
  camera: SiteDecision
  microphone: SiteDecision
  clipboard: SiteDecision
}
export interface SiteChange {
  origin: string
  device: 'camera' | 'microphone' | 'clipboard' | 'all'
  decision: 'ask' | 'block'
}

export interface BrowserPage {
  temporaryId?: string
  browserPageId: string
  target: BrowserTarget
  url: string
  title: string
  viewport: BrowserViewport
  appearance: BrowserAppearance
  profileId: string
  ownerKey: string | null
  openedBySessionId?: string
  hostKind: BrowserHostKind
  loadState: BrowserLoadState
  control?: BrowserPageControl
  agentUse?: BrowserAgentUse
  problem?: BrowserProblem
  canGoBack: boolean
  canGoForward: boolean
  devToolsOpen: boolean
  annotationTool: BrowserAnnotationTool | null
  recording?: BrowserRecordingState | null
  zoomFactor?: number
  dialog?: BrowserPageDialog | null
  basicAuthChallenge?: BrowserBasicAuthChallenge | null
  fileChooser?: BrowserFileChooser | null
  openerPageId?: string
  linkSource?: BrowserLinkSource
  selectMenuId?: string
  downloads?: BrowserDownload[]
  automaticLabel?: boolean
  label: string
  createdAt: number
}

export interface BrowserPageControl {
  generation: number
  controller: 'agent' | 'unclaimed' | 'you' | 'another-viewer' | 'changing'
}

export function browserControlAction(page: Pick<BrowserPage, 'control'>): 'take' | 'release' | null {
  switch (page.control?.controller) {
    case 'you': return 'release'
    case 'unclaimed':
    case 'agent': return 'take'
    default: return null
  }
}

export function browserInputNotice(page: Pick<BrowserPage, 'control'>): string | null {
  switch (page.control?.controller) {
    case 'agent': return 'An agent controls this page.'
    case 'another-viewer': return 'Another viewer controls this page.'
    case 'changing': return 'Waiting for the current action to finish.'
    default: return null
  }
}

export function browserWatchNotice(page: Pick<BrowserPage, 'ownerKey'>, personKey: string | null | undefined): string | null {
  if (personKey === undefined || page.ownerKey === personKey) return null
  return page.ownerKey === null
    ? 'This browser page belongs to work of the host itself. You can watch it, but you cannot use it.'
    : 'This browser page is signed in as another person. You can watch it, but only they can use it.'
}

export interface BrowserLinkSource {
  browserPageId: string
  isBackground: boolean
}

export interface BrowserPageDialog {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload'
  message: string
  defaultPrompt?: string
  sequence: number
}

export interface BrowserBasicAuthChallenge {
  id: string
  origin: string
  realm: string
  expiresAt: number
}

export interface BrowserBasicAuthAnswer {
  id: string
  origin: string
  credentials: { username: string; password: string } | null
}

export interface BrowserDialogAnswer {
  accept: boolean
  promptText?: string
}

export interface BrowserFileChooser {
  multiple: boolean
  sequence: number
}

export interface BrowserDownload {
  downloadId: string
  fileName: string
  assetId: string
  sizeBytes: number
  at: number
}

export const BROWSER_DOWNLOADS_KEPT = 5

export const BROWSER_ZOOM_LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const

export function browserZoomOf(page: Pick<BrowserPage, 'zoomFactor'>): number {
  return page.zoomFactor ?? 1
}

export function stepBrowserZoom(current: number, step: 1 | -1): number {
  if (step > 0) return BROWSER_ZOOM_LEVELS.find((level) => level > current + 0.001) ?? BROWSER_ZOOM_LEVELS.at(-1)!
  return [...BROWSER_ZOOM_LEVELS].reverse().find((level) => level < current - 0.001) ?? BROWSER_ZOOM_LEVELS[0]
}

export function isBrowserZoomLevel(value: number): boolean {
  return BROWSER_ZOOM_LEVELS.some((level) => Math.abs(level - value) < 0.001)
}

export interface BrowserGuestSize {
  width: number
  height: number
}

export function browserGuestViewport(page: Pick<BrowserPage, 'viewport' | 'zoomFactor'>): BrowserGuestSize {
  const zoom = browserZoomOf(page)
  return { width: Math.round(page.viewport.width / zoom), height: Math.round(page.viewport.height / zoom) }
}

export interface BrowserAgentUse {
  running: number
  verb: string
  sessionId?: string
  at: number
}

export type BrowserCloseResult =
  | { closed: true }
  | { closed: false; reason: 'agent-use'; agentUse: BrowserAgentUse }

export const BROWSER_ANNOTATION_TOOLS = [
  'select',
  'pick',
  'region',
  'draw',
] as const

export type BrowserAnnotationTool = (typeof BROWSER_ANNOTATION_TOOLS)[number]

export const BROWSER_MARK_TOOLS = ['pick', 'region', 'draw'] as const

export interface BrowserAnnotation {
  id: string
  tool: (typeof BROWSER_MARK_TOOLS)[number]
  rect: { x: number; y: number; width: number; height: number }
  path?: { x: number; y: number }[]
  element?: BrowserElement
  elements?: BrowserElement[]
  note?: string
  scroll?: { x: number; y: number }
  createdAt: number
  number?: number
}

export interface BrowserAnnotationState {
  browserPageId: string
  annotations: BrowserAnnotation[]
}

export type BrowserAnnotateOp =
  | { kind: 'note'; annotationId: string; note: string }
  | { kind: 'remove'; annotationId: string }
  | { kind: 'clear' }
  | {
      kind: 'browserRegion'
      rect: { x: number; y: number; width: number; height: number } | null
      commit?: boolean
    }
  | { kind: 'mark'; tool: 'draw'; path: { x: number; y: number }[] }
  | { kind: 'mark'; tool: 'region'; rect: { x: number; y: number; width: number; height: number } }
  | {
      kind: 'reveal'
      tool: (typeof BROWSER_MARK_TOOLS)[number]
      pin: number
      rect: { x: number; y: number; width: number; height: number }
      path?: { x: number; y: number }[]
      scroll?: { x: number; y: number }
      ref?: string
      identifier?: string
    }

export interface BrowserProblem {
  kind: 'target-unreachable' | 'load-failed' | 'no-surface' | 'surface-crashed'
  message: string
}

export type BrowserDetachReason = 'released' | 'crashed'

export interface BrowserDiscoveredTarget {
  url: string
  port: number
  pid: number
  cwd: string
  worktreePath?: string
  branch?: string
  projectRoot?: string
  title?: string
}

export interface BrowserElement {
  role: string
  label: string
  rect: { x: number; y: number; width: number; height: number }
  ref: string
  identifier?: string
  source?: { file: string; line: number; column: number }
  disabled?: boolean
  value?: string
  coveredBy?: string
}

export interface BrowserWebVitals {
  ttfbMs?: number
  fcpMs?: number
  lcpMs?: number
  cls?: number
  domContentLoadedMs?: number
  loadMs?: number
}

export interface BrowserActionEvent {
  action: string
  status: 'running' | 'succeeded' | 'failed' | 'interrupted'
  startedAt: number
  completedAt?: number
  error?: string
}

export interface BrowserSnapshot {
  browserPageId: string
  url: string
  title: string
  viewport: BrowserViewport
  appearance: BrowserAppearance
  screenshot?: string
  accessibilityTree?: string
  elements: BrowserElement[]
  console: BrowserConsoleEntry[]
  network: BrowserNetworkEntry[]
  actionTimeline?: BrowserActionEvent[]
  vitals?: BrowserWebVitals
  loading?: boolean
  visibleText?: string
  changedDuringCapture?: 'content' | 'navigation'
  capturedAt: number
}

export interface BrowserCaptureChatRef {
  sessionId: string
  token: string
}

export interface BrowserCaptureAttachment {
  hostPath: string
  name: string
  mimeType: 'image/png' | 'video/mp4'
  size: number
}

export interface BrowserSnapshotRef {
  chat?: BrowserCaptureChatRef
  browserPageId: string
  assetId: string
  url: string
  title: string
  viewport: string
  appearance: BrowserAppearance
  elementCount: number
  consoleErrors: number
  capturedAt: number
}

export type BrowserEvidenceTarget =
  | { kind: 'task'; issueId: string }
  | { kind: 'pr'; number: number; cwd: string }

export interface BrowserEvidence {
  chat?: BrowserCaptureChatRef
  browserPageId: string
  assetId: string
  hostPath: string
  attachedTo: string
  publishedUrl?: string
  url: string
  viewport: string
  capturedAt: number
}

export interface BrowserRecordingState {
  startedAt: number
  startedBy: 'user' | 'agent'
}

export interface BrowserRecordingRef {
  chat?: BrowserCaptureChatRef
  browserPageId: string
  assetId: string
  hostPath: string
  url: string
  title: string
  viewport: string
  durationMs: number
  sizeBytes: number
  stoppedBy?: 'duration-limit' | 'size-limit' | 'page-closed'
  capturedAt: number
}

export interface BrowserRecordingStopRequest {
  browserPageId: string
  attach?: BrowserEvidenceTarget
  caption?: string
}

export interface BrowserRecordingResult {
  recording: BrowserRecordingRef
  attachedTo?: string
  publishedUrl?: string
  attachError?: string
}

export interface BrowserCaptureRequest {
  sessionId?: string
  browserPageId: string
  attach?: BrowserEvidenceTarget
  caption?: string
}

export interface BrowserEvidenceOptions {
  worktreePath?: string
  branch?: string
  pullRequest?: { number: number; url: string }
}

export function snapshotViewportLabel(viewport: BrowserViewport): string {
  const label = viewportLabel(viewport)
  return `${label} — ${viewport.width}×${viewport.height}`
}

export interface BrowserSnapshotOptions {
  screenshot?: boolean
  maxElements?: number
  vitals?: boolean
}

export type BrowserNavigateOp =
  | { kind: 'goto'; url: string }
  | { kind: 'back' }
  | { kind: 'forward' }
  | { kind: 'reload'; ignoreCache?: boolean }

type PointerTarget = { ref?: string; x?: number; y?: number; timeoutMs?: number }

export type BrowserInteractOp =
  | (PointerTarget & { kind: 'click'; button?: 'left' | 'middle' | 'right'; clickCount?: 1 | 2 | 3 })
  | { kind: 'type'; ref?: string; text: string; clear?: boolean; timeoutMs?: number }
  | { kind: 'press'; key: string; modifiers?: ('Alt' | 'Control' | 'ControlOrMeta' | 'Meta' | 'Shift')[] }
  | { kind: 'scroll'; ref?: string; deltaX?: number; deltaY: number; timeoutMs?: number }
  | { kind: 'evaluate'; expression: string }
  /** `frames` is the alternative that also passes: its text in a visible child frame, and its expression in the page. */
  | { kind: 'waitFor'; expression: string; frames?: { text: string; expression: string }; timeoutMs?: number }
  | (PointerTarget & { kind: 'hover' })
  | { kind: 'select'; ref: string; values: string[]; timeoutMs?: number }
  | { kind: 'drag'; ref: string; toRef: string; timeoutMs?: number }
  | { kind: 'clickAt'; x: number; y: number; selectMenu?: true }
  | { kind: 'answerSelectMenu'; id: string; index: number | null }
  | { kind: 'scrollAt'; x: number; y: number; deltaY: number }
  | { kind: 'insertText'; text: string }

export interface BrowserInteractResult {
  ok: boolean
  value?: string
  message?: string
  selectMenu?: BrowserSelectMenu
}

export interface BrowserSelectMenu {
  id: string
  options: { label: string; disabled: boolean }[]
  selectedIndex: number
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserOpenRequest {
  temporary?: boolean
  target: BrowserTarget
  presetId?: string
  orientation?: BrowserOrientation
  appearance?: BrowserAppearance
  label?: string
  profileId?: string
  requestSurface?: boolean
}

export const BROWSER_BLANK_URL = 'about:blank'

export const BROWSER_PARTITION_PREFIX = 'persist:solus-browser'

export function browserPartition(projectRoot: string | undefined): string {
  if (!projectRoot) return BROWSER_PARTITION_PREFIX
  let hash = 5381
  for (let i = 0; i < projectRoot.length; i += 1) {
    hash = ((hash << 5) + hash + projectRoot.charCodeAt(i)) | 0
  }
  return `${BROWSER_PARTITION_PREFIX}-${(hash >>> 0).toString(36)}`
}

export const BROWSER_DEFAULT_PROFILE_ID = 'default'
export const BROWSER_DEFAULT_PROFILE_NAME = 'Default'
export const BROWSER_PROFILE_NAME_MAX = 40

const BROWSER_PROFILE_SEGMENT = 'p'

const BROWSER_PROFILE_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

export function isBrowserProfileId(id: string): boolean {
  return BROWSER_PROFILE_ID_PATTERN.test(id)
}

export function browserProfileIdFor(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/, '')
}

const BROWSER_PERSON_SEGMENT = 'u'

export const BROWSER_UNSAVED_PARTITION_PREFIX = 'solus-browser-unsaved'

function personSegment(personKey: string): string {
  let hex = ''
  for (const byte of new TextEncoder().encode(personKey)) hex += byte.toString(16).padStart(2, '0')
  return hex
}

export function browserProfilePartition(
  projectRoot: string | undefined,
  profileId: string | undefined,
  personKey: string | null,
  temporaryId?: string,
): string {
  if (temporaryId) return BROWSER_UNSAVED_PARTITION_PREFIX + '-' + temporaryId
  const base = browserPartition(projectRoot)
  if (personKey === null) return base.replace(BROWSER_PARTITION_PREFIX, BROWSER_UNSAVED_PARTITION_PREFIX)
  const person = `${base}-${BROWSER_PERSON_SEGMENT}-${personSegment(personKey)}`
  if (!profileId || profileId === BROWSER_DEFAULT_PROFILE_ID) return person
  return `${person}-${BROWSER_PROFILE_SEGMENT}-${profileId}`
}

export interface BrowserProfile {
  id: string
  name: string
  createdAt: number
  builtIn: boolean
}

export interface BrowserProfileSet {
  projectRoot?: string
  profiles: BrowserProfile[]
  defaultProfileId: string
}

export function browserProfileName(set: BrowserProfileSet | null, profileId: string): string {
  const found = set?.profiles.find((profile) => profile.id === profileId)
  if (found) return found.name
  return profileId === BROWSER_DEFAULT_PROFILE_ID ? BROWSER_DEFAULT_PROFILE_NAME : profileId
}

export const BROWSER_COOKIE_BROWSERS = ['firefox', 'chrome', 'safari'] as const

export type BrowserCookieBrowser = (typeof BROWSER_COOKIE_BROWSERS)[number]

export interface BrowserCookieSource {
  id: string
  label: string
  browser: BrowserCookieBrowser
  lastUsedAt?: number
  importable: number
  unavailable?: string
  canRequestAccess?: boolean
  unlockPrompt?: string
}

export interface BrowserCookieSourceScan {
  supported: boolean
  unavailable?: string
  sources: BrowserCookieSource[]
}

export interface BrowserCookieImportRequest {
  sourceId: string
  projectRoot?: string
  profileId: string
  consent: true
}

export interface BrowserCookieSkipCounts {
  expired: number
  partitioned: number
  container: number
  encrypted: number
  unsupported: number
}

export interface BrowserCookieImportResult {
  profileId: string
  read: number
  imported: number
  skipped: BrowserCookieSkipCounts
  failed: number
}

export interface BrowserSurfaceReport {
  url: string
  title: string
  loadState: BrowserLoadState
  canGoBack: boolean
  canGoForward: boolean
  failure?: string
}

export interface BrowserFrameHeader {
  browserPageId: string
  seq: number
}

export const BROWSER_FRAME_MAX_DIMENSION = 2560
export const BROWSER_FRAME_QUALITY = 75

export interface BrowserFrameCaps {
  maxWidth: number
  maxHeight: number
}

export function largestFrameCaps(all: Iterable<BrowserFrameCaps>): BrowserFrameCaps | null {
  let maxWidth = 0
  let maxHeight = 0
  for (const caps of all) {
    maxWidth = Math.max(maxWidth, caps.maxWidth)
    maxHeight = Math.max(maxHeight, caps.maxHeight)
  }
  return maxWidth > 0 && maxHeight > 0 ? { maxWidth, maxHeight } : null
}
