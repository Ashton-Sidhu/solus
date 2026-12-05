import { z } from 'zod'


export const LOCAL_DEVICE_HOST_ID = 'local'
export const DEVICE_HUB_VERSION = '0.26.1'
export const AGENT_DEVICE_VERSION = '0.21.43'

export const DEVICE_PLATFORMS = ['ios', 'android'] as const
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number]

const deviceHostIdSchema = z.string().trim().min(1).max(128)
const deviceIdSchema = z.string().trim().min(1).max(256)

const deviceHostFields = {
  id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/).refine((id) => id !== LOCAL_DEVICE_HOST_ID, {
    message: 'The local device host id is reserved.',
  }),
  label: z.string().trim().min(1).max(80),
}

export const sshDeviceHostConfigSchema = z.object({
  ...deviceHostFields,
  target: z.string().trim().min(1).max(255).regex(/^[^\s-][^\s]*$/),
  identityFile: z.string().trim().min(1).max(1024).optional(),
  port: z.number().int().min(1).max(65535).optional(),
})
export type SshDeviceHostConfig = z.infer<typeof sshDeviceHostConfigSchema>
export type SshDeviceHostConfigInput = z.input<typeof sshDeviceHostConfigSchema>

export const sshDeviceHostConfigsSchema = z.array(sshDeviceHostConfigSchema).max(16).refine(
  (hosts) => new Set(hosts.map((host) => host.id)).size === hosts.length,
  { message: 'Device host ids must be unique.' },
)

const deviceSecretSchema = z.string().trim().max(4096).regex(/^[\x21-\x7e]*$/)
export const simlockDeviceHostConfigSchema = z.object({
  ...deviceHostFields,
  kind: z.literal('simlock'),
  gatewayUrl: z.string().trim().url().refine((value) => {
    try {
      const url = new URL(value)
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
    } catch { return false }
  }, { message: 'Enter the gateway origin, without a path or credentials.' }),
  agentToken: deviceSecretSchema.default(''),
  maxLeases: z.number().int().min(1).max(20).default(2),
  maxLeaseMinutes: z.number().int().min(5).max(240).default(60),
})
export const cloudDeviceHostConfigSchema = simlockDeviceHostConfigSchema
export type CloudDeviceHostConfig = z.infer<typeof cloudDeviceHostConfigSchema>
export type SimlockDeviceHostConfig = z.infer<typeof simlockDeviceHostConfigSchema>
export const deviceHostConfigSchema = z.union([cloudDeviceHostConfigSchema, sshDeviceHostConfigSchema])
export type DeviceHostConfig = z.infer<typeof deviceHostConfigSchema>
export const DEVICE_SECRET_SAVED = '********'

export interface DeviceSettingsState {
  enabled: boolean
  agentAccessEnabled: boolean
  onboardingCompleted: boolean
  autoShowAgentDevices: boolean
  sshHosts: SshDeviceHostConfig[]
  cloudHosts?: CloudDeviceHostConfig[]
}

export interface DeviceSummary {
  deviceHostId: string
  deviceId: string
  platform: DevicePlatform
  name: string
  version: string
  booted: boolean
  physical: boolean
  unavailableReason?: string
  needsPairing?: boolean
}

export interface DevicePlatformAvailability {
  platform: DevicePlatform
  available: boolean
  reason?: string
}

export interface DeviceToolVersion {
  requiredVersion: string
  installedVersions: string[]
  runningVersion: string | null
}

export interface DeviceToolVersions {
  hub: DeviceToolVersion
  agent: DeviceToolVersion
}

export interface DeviceHostSummary {
  deviceHostId: string
  kind: 'local' | 'ssh' | 'simlock'
  config?: CloudDeviceHostConfig
  label: string
  platforms: DevicePlatformAvailability[]
  tools?: DeviceToolVersions
  toolInspectionError?: string
  hubInstalled: boolean
  agentDeviceInstalled: boolean
}

export type DeviceHostStatus = 'disabled' | 'idle' | 'installing' | 'starting' | 'ready' | 'failed'

export interface DeviceHostStatusEntry {
  deviceHostId: string
  status: DeviceHostStatus
  detail?: string
}

export interface DevicePreview {
  devicePreviewId: string
  sessionId: string
  deviceHostId: string
  deviceId: string
  platform: DevicePlatform
  openedAt: number
  openedBy: 'user' | 'agent'
}

export interface DeviceBooting {
  deviceHostId: string
  deviceId: string
  sessionId: string
}

export type DeviceControlHolder =
  | { kind: 'user'; clientId: string; userId?: string; label: string }
  | { kind: 'agent'; sessionId: string; label: string }

export interface DeviceControlLease {
  deviceHostId: string
  deviceId: string
  holder: DeviceControlHolder
  generation: number
  expiresAt: number
}

export interface DeviceControlState {
  deviceHostId: string
  deviceId: string
  lease: DeviceControlLease | null
  agentPaused: boolean
}

export interface DeviceState {
  revision: number
  settings: Omit<DeviceSettingsState, 'sshHosts' | 'cloudHosts'>
  hosts: DeviceHostSummary[]
  hostStatuses: DeviceHostStatusEntry[]
  devices: DeviceSummary[]
  previews: DevicePreview[]
  booting: DeviceBooting[]
  controls: DeviceControlState[]
  builds: DeviceBuild[]
  runs: DeviceRun[]
}

export interface DeviceBuild {
  buildId: string
  platform: DevicePlatform
  runsOn: 'simulator' | 'device' | 'any'
  appId: string | null
  name: string
  sessionId: string
  sizeBytes: number
  createdAt: number
  assetId: string | null
  lastInstall: { deviceHostId: string; deviceId: string; deviceName: string; installedAt: number } | null
}

export function deviceBuildFits(build: DeviceBuild, device: DeviceSummary): { fits: true } | { fits: false; reason: string } {
  if (build.platform !== device.platform) return { fits: false, reason: `This is an ${build.platform === 'ios' ? 'iOS' : 'Android'} build.` }
  if (device.deviceHostId !== LOCAL_DEVICE_HOST_ID) return { fits: false, reason: 'Builds install only on devices connected to the Solus host itself.' }
  if (device.unavailableReason) return { fits: false, reason: device.unavailableReason }
  if (build.runsOn === 'simulator' && device.physical) return { fits: false, reason: 'This is a simulator build. Build for a device (generic/platform=iOS) to install it on an iPhone or iPad.' }
  if (build.runsOn === 'device' && !device.physical) return { fits: false, reason: 'This is a device build. Build for the simulator to install it there.' }
  if (!device.booted) return { fits: false, reason: `${device.name} is not running. Open it first.` }
  return { fits: true }
}

export const DEVICE_CAPABILITY = 'devices'


export const deviceTargetSchema = z.object({
  deviceHostId: deviceHostIdSchema.default(LOCAL_DEVICE_HOST_ID),
  deviceId: deviceIdSchema,
})
export type DeviceTarget = z.input<typeof deviceTargetSchema>

export const deviceConfigureRequestSchema = z.object({
  enabled: z.boolean().optional().describe('Device support (simulators, emulators, and phones). When off, every device action fails. Turning it on installs the device tools and starts the hub.'),
  agentAccessEnabled: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
  autoShowAgentDevices: z.boolean().optional().describe('When on, a device that an agent opens shows next to the conversation of that agent.'),
})
export type DeviceConfigureRequest = z.infer<typeof deviceConfigureRequestSchema>

export const deviceOpenRequestSchema = deviceTargetSchema.extend({
  sessionId: z.string().min(1).max(200),
  platform: z.enum(DEVICE_PLATFORMS),
  boot: z.boolean().optional(),
})
export type DeviceOpenRequest = z.input<typeof deviceOpenRequestSchema>

export const deviceCloseRequestSchema = z.object({
  sessionId: z.string().min(1).max(200),
  deviceHostId: deviceHostIdSchema.optional(),
  deviceId: deviceIdSchema.optional(),
})
export type DeviceCloseRequest = z.infer<typeof deviceCloseRequestSchema>

export const deviceShutdownRequestSchema = deviceTargetSchema.extend({
  platform: z.enum(DEVICE_PLATFORMS),
})
export type DeviceShutdownRequest = z.input<typeof deviceShutdownRequestSchema>

export const deviceToolUpdateRequestSchema = z.object({
  deviceHostId: deviceHostIdSchema.default(LOCAL_DEVICE_HOST_ID),
  tool: z.enum(['hub', 'agent']),
})
export type DeviceToolUpdateRequest = z.input<typeof deviceToolUpdateRequestSchema>

export interface DeviceHostTestResult {
  ok: boolean
  isLocal: boolean
  summary?: DeviceHostSummary
  checks: { name: 'ssh' | 'node' | 'npm' | 'xcode' | 'android' | 'simlock'; ok: boolean; detail?: string }[]
}


export const deviceControlRequestSchema = deviceTargetSchema.extend({
  sessionId: z.string().min(1).max(200).optional(),
})
export type DeviceControlRequest = z.input<typeof deviceControlRequestSchema>

export interface DeviceControlResult {
  lease: DeviceControlLease
  control: DeviceControlState
}


export const DEVICE_BUTTONS = ['home', 'back', 'recents', 'power', 'appSwitcher'] as const
export type DeviceButton = (typeof DEVICE_BUTTONS)[number]

export const DEVICE_ORIENTATIONS = ['portrait', 'landscape_left', 'portrait_upside_down', 'landscape_right'] as const
export type DeviceOrientation = (typeof DEVICE_ORIENTATIONS)[number]

export type DeviceInput =
  | { kind: 'pointer'; phase: 'down' | 'move' | 'up' | 'cancel'; x: number; y: number }
  | { kind: 'text'; text: string }
  | { kind: 'key'; phase: 'down' | 'up'; code: string; key: string; hasModifier?: boolean }
  | { kind: 'scroll'; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: 'button'; button: DeviceButton }
  | { kind: 'rotate' }


export interface DeviceStreamUrl {
  path: string
  serveSimOnly?: boolean
  cloud?: boolean
  platform: DevicePlatform
}

export interface DeviceScreenConfig {
  width: number
  height: number
  orientation: DeviceOrientation
  screenId?: number
}



export const DEVICE_TEXT_SIZES = ['small', 'default', 'large', 'extra-large'] as const
export type DeviceTextSize = (typeof DEVICE_TEXT_SIZES)[number]
export const DEVICE_COLOR_FILTERS = ['none', 'grayscale', 'red-green', 'green-red', 'blue-yellow'] as const
export type DeviceColorFilter = (typeof DEVICE_COLOR_FILTERS)[number]
export const DEVICE_TOGGLES = ['reduceMotion', 'increaseContrast', 'reduceTransparency', 'showBorders', 'voiceOver', 'networkEnabled'] as const
export type DeviceToggle = (typeof DEVICE_TOGGLES)[number]
export const DEVICE_PERMISSIONS = [
  'camera', 'microphone', 'photos', 'contacts', 'calendar', 'reminders', 'location', 'notifications', 'motion', 'media-library', 'faceid',
] as const
export type DevicePermission = (typeof DEVICE_PERMISSIONS)[number]

export interface DeviceSettings {
  appearance?: 'light' | 'dark'
  textSize?: DeviceTextSize
  reduceMotion?: boolean
  increaseContrast?: boolean
  reduceTransparency?: boolean
  showBorders?: boolean
  voiceOver?: boolean
  liquidGlass?: 'clear' | 'tinted'
  colorFilter?: DeviceColorFilter
  networkEnabled?: boolean
}

export interface DeviceForegroundApp {
  appId: string
  name?: string
  version?: string
}

export interface DeviceDetail {
  deviceHostId: string
  deviceId: string
  settings: DeviceSettings
  foregroundApp: DeviceForegroundApp | null
  readAt: number
}

const appIdSchema = z.string().trim().min(1).max(255).regex(/^[A-Za-z0-9._-]+$/)

export const devicePushPayloadSchema = z.union([
  z.object({ kind: z.literal('text'), body: z.string().min(1).max(1000) }),
  z.object({ kind: z.literal('json'), json: z.string().min(2).max(4096) }),
])

export const deviceActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setAppearance'), value: z.enum(['light', 'dark']) }),
  z.object({ type: z.literal('setTextSize'), value: z.enum(DEVICE_TEXT_SIZES) }),
  z.object({ type: z.literal('setToggle'), setting: z.enum(DEVICE_TOGGLES), value: z.boolean() }),
  z.object({ type: z.literal('setLiquidGlass'), value: z.enum(['clear', 'tinted']) }),
  z.object({ type: z.literal('setColorFilter'), value: z.enum(DEVICE_COLOR_FILTERS) }),
  z.object({ type: z.literal('setOrientation'), value: z.enum(DEVICE_ORIENTATIONS) }),
  z.object({ type: z.literal('setLocation'), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }),
  z.object({ type: z.literal('clearLocation') }),
  z.object({
    type: z.literal('setPermission'),
    appId: appIdSchema,
    permission: z.enum(DEVICE_PERMISSIONS),
    decision: z.enum(['grant', 'revoke', 'reset']),
  }),
  z.object({ type: z.literal('openUrl'), url: z.string().trim().min(1).max(2048).regex(/^[a-zA-Z][a-zA-Z0-9+.-]*:/) }),
  z.object({ type: z.literal('launchApp'), appId: appIdSchema }),
  z.object({ type: z.literal('terminateApp'), appId: appIdSchema }),
  z.object({ type: z.literal('sendPush'), appId: appIdSchema, payload: devicePushPayloadSchema }),
])
export type DeviceAction = z.infer<typeof deviceActionSchema>
export type DeviceActionType = DeviceAction['type']

export const deviceActionRequestSchema = deviceTargetSchema.extend({
  action: deviceActionSchema,
})
export type DeviceActionRequest = z.input<typeof deviceActionRequestSchema>

const IOS_ACTIONS: readonly DeviceActionType[] = [
  'setAppearance', 'setTextSize', 'setToggle', 'setLiquidGlass', 'setColorFilter', 'setLocation',
  'clearLocation', 'setPermission', 'openUrl', 'launchApp', 'terminateApp', 'sendPush',
]
const ANDROID_ACTIONS: readonly DeviceActionType[] = [
  'setAppearance', 'setTextSize', 'setToggle', 'setOrientation', 'setLocation',
  'setPermission', 'openUrl', 'launchApp', 'terminateApp',
]
const IOS_TOGGLES: readonly DeviceToggle[] = ['reduceMotion', 'increaseContrast', 'reduceTransparency', 'showBorders', 'voiceOver']
const ANDROID_TOGGLES: readonly DeviceToggle[] = ['reduceMotion', 'networkEnabled']
const IOS_PERMISSIONS: readonly DevicePermission[] = DEVICE_PERMISSIONS
const ANDROID_PERMISSIONS: readonly DevicePermission[] = ['camera', 'microphone', 'photos', 'contacts', 'calendar', 'location', 'notifications', 'motion']

export function deviceSupportsAction(platform: DevicePlatform, action: DeviceAction): boolean {
  if (!(platform === 'ios' ? IOS_ACTIONS : ANDROID_ACTIONS).includes(action.type)) return false
  if (action.type === 'setToggle') return (platform === 'ios' ? IOS_TOGGLES : ANDROID_TOGGLES).includes(action.setting)
  if (action.type === 'setPermission') {
    if (platform === 'android' && action.decision === 'reset') return false
    return (platform === 'ios' ? IOS_PERMISSIONS : ANDROID_PERMISSIONS).includes(action.permission)
  }
  return true
}

export function deviceSupportedToggles(platform: DevicePlatform): readonly DeviceToggle[] {
  return platform === 'ios' ? IOS_TOGGLES : ANDROID_TOGGLES
}

export function deviceSupportedPermissions(platform: DevicePlatform): readonly DevicePermission[] {
  return platform === 'ios' ? IOS_PERMISSIONS : ANDROID_PERMISSIONS
}

export function deviceSupportsButton(platform: DevicePlatform, button: DeviceButton): boolean {
  if (platform === 'ios') return button === 'home' || button === 'appSwitcher' || button === 'power'
  return true
}


export const deviceInstallRequestSchema = deviceTargetSchema.extend({
  buildId: z.string().trim().min(1).max(128),
  launch: z.boolean().optional(),
})
export type DeviceInstallRequest = z.input<typeof deviceInstallRequestSchema>


export const deviceRunProfileSchema = z.object({
  name: z.string().trim().min(1).max(60),
  platform: z.enum(DEVICE_PLATFORMS),
  target: z.enum(['simulator', 'device', 'any']),
  cwd: z.string().trim().max(512).default('.'),
  command: z.array(z.string().max(1024)).min(1).max(64),
  artifact: z.string().trim().min(1).max(1024),
  appId: z.string().trim().max(255).regex(/^[A-Za-z0-9._-]*$/).optional(),
})
export type DeviceRunProfile = z.infer<typeof deviceRunProfileSchema>
export const MAX_DEVICE_RUN_PROFILES = 10

export const DEVICE_RUN_MODES = ['dev', 'device'] as const
export type DeviceRunMode = (typeof DEVICE_RUN_MODES)[number]

export const DEVICE_RUN_TARGETS = ['ios-simulator', 'ios-device', 'android'] as const
export type DeviceRunTarget = (typeof DEVICE_RUN_TARGETS)[number]
export const DEVICE_RUN_TARGET_LABELS = { 'ios-simulator': 'iOS Simulator', 'ios-device': 'iPhone or iPad', android: 'Android' } as const satisfies { [target in DeviceRunTarget]: string }

export type DeviceRunStage = 'preparing' | 'starting' | 'running' | 'stopping' | 'building' | 'installing' | 'done' | 'failed' | 'cancelled'

export interface DeviceRun {
  runId: string
  profileName: string
  mode: DeviceRunMode
  target: DeviceRunTarget | null
  source: 'main' | 'conversation'
  commit: string
  outputCommit?: string
  checkout: string
  checkoutPath: string
  projectPath: string
  branch: string | null
  deviceHostId: string | null
  deviceId: string | null
  deviceName: string | null
  stage: DeviceRunStage
  lastLine: string | null
  error: string | null
  buildId: string | null
  startedAt: number
  endedAt: number | null
}

export function isDeviceRunActive(run: Pick<DeviceRun, 'stage'>): boolean {
  return ['preparing', 'starting', 'running', 'stopping', 'building', 'installing'].includes(run.stage)
}

export const deviceRunStartRequestSchema = z.object({
  deviceHostId: deviceHostIdSchema.optional(),
  deviceId: deviceIdSchema.optional(),
  mode: z.enum(DEVICE_RUN_MODES),
  target: z.enum(DEVICE_RUN_TARGETS).optional(),
  source: z.enum(['main', 'conversation']),
  branch: z.string().min(1).max(255).optional(),
  checkoutPath: z.string().trim().min(1).max(4096),
  profileName: z.string().trim().min(1).max(60).optional(),
  sessionId: z.string().min(1).max(200).optional(),
  approve: z.boolean().optional(),
})
export type DeviceRunStartRequest = z.input<typeof deviceRunStartRequestSchema>

export interface DeviceRunLog {
  runId: string
  text: string
  truncated: boolean
}



export interface DeviceSigningTeam {
  teamId: string
  name: string
}

export interface DeviceProjectInfo {
  isMobileApp: boolean
  platforms: DevicePlatform[]
  markers: string[]
  usesExpo?: boolean
  usesReactNative?: boolean
}


export const deviceScreenshotRequestSchema = deviceTargetSchema.extend({
  sessionId: z.string().min(1).max(200).optional(),
})
export type DeviceScreenshotRequest = z.input<typeof deviceScreenshotRequestSchema>

export interface DeviceScreenshotResult {
  device: DeviceSummary
  assetId: string
  width: number
  height: number
  capturedAt: number
}


export const DEVICE_ERROR_CODES = [
  'feature_disabled', 'host_unavailable', 'platform_unavailable', 'device_not_found', 'boot_failed',
  'command_failed', 'request_failed', 'action_unsupported', 'helper_missing', 'control_required',
  'control_busy', 'agent_paused', 'session_forbidden', 'invalid_request',
  'confirmation_required',
] as const
export type DeviceErrorCode = (typeof DEVICE_ERROR_CODES)[number]

export const DEVICE_ERROR_PREFIX = 'device_error:'

export function formatDeviceError(code: DeviceErrorCode, message: string): string {
  return `${DEVICE_ERROR_PREFIX}${code}: ${message}`
}

export interface ParsedDeviceError {
  code: DeviceErrorCode
  message: string
}

export function parseDeviceError(message: string): ParsedDeviceError | null {
  const index = message.indexOf(DEVICE_ERROR_PREFIX)
  if (index < 0) return null
  const rest = message.slice(index + DEVICE_ERROR_PREFIX.length)
  const colon = rest.indexOf(': ')
  if (colon < 0) return null
  const name = rest.slice(0, colon)
  const code = DEVICE_ERROR_CODES.find((candidate) => candidate === name)
  return code ? { code, message: rest.slice(colon + 2) } : null
}

export function deviceToolInstallMessage(name: string, tool: DeviceToolVersion | undefined): string {
  if (!tool) return `Installing ${name}…`
  const previous = tool.runningVersion
    ?? [...tool.installedVersions].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
  return previous && !tool.installedVersions.includes(tool.requiredVersion)
    ? `Updating ${name} from ${previous} to ${tool.requiredVersion}…`
    : `Installing ${name} ${tool.requiredVersion}…`
}
