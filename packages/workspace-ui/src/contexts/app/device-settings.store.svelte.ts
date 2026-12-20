
import type { PanelSectionId } from '@solus/client-core/project-panel'
import { z } from 'zod'
import {
  DEFAULT_DEVICE_SETTINGS,
  deviceSettingsSchema,
  type DeviceSettings,
} from '@solus/contracts/settings'
import { clampZoomFactor, ZOOM_FACTOR_DEFAULT } from '@solus/contracts/zoom'
import type { BindingOverrides } from '../../lib/keybindings/editing'
import { KEYBINDINGS } from '../../lib/keybindings/manifest'
import { SKY_SCENE_CHOICES, type SkySceneChoice } from '../../lib/sky-scene'

const DEVICE_SETTINGS_KEY = 'solus.device-settings.v1'
export const DEVICE_LAYOUT_KEY = 'solus.device-layout.v1'

export type ProjectPanelSectionId = PanelSectionId
const DEFAULT_PROJECT_PANEL_COLLAPSED = {
  goal: false,
  environment: false,
  resources: false,
  bookmarks: false,
  servers: false,
  git: false,
  agents: false,
  webhooks: false,
} as const satisfies Record<ProjectPanelSectionId, boolean>

const keyComboSchema = z.object({
  code: z.string().min(1),
  alt: z.boolean().optional(),
  shift: z.boolean().optional(),
  meta: z.boolean().optional(),
  ctrl: z.boolean().optional(),
  mod: z.boolean().optional(),
})

const keybindingsSchema = z.record(z.string(), keyComboSchema.nullable()).transform((bindings) => {
  const valid: BindingOverrides = {}
  for (const [id, combo] of Object.entries(bindings)) {
    if (id in KEYBINDINGS) valid[id] = combo
  }
  return valid
})

const projectPanelCollapsedSchema = z.object({
  goal: z.boolean().optional(),
  environment: z.boolean().optional(),
  resources: z.boolean().optional(),
  bookmarks: z.boolean().optional(),
  servers: z.boolean().optional(),
  git: z.boolean().optional(),
  agents: z.boolean().optional(),
  webhooks: z.boolean().optional(),
}).transform((collapsed) => ({ ...DEFAULT_PROJECT_PANEL_COLLAPSED, ...collapsed }))

const projectLocationSchema = z.object({
  serverId: z.string().min(1),
  directory: z.string().min(1),
  projectId: z.string().min(1).optional(),
  noProject: z.literal(true).optional(),
})

export type ProjectLocation = z.infer<typeof projectLocationSchema>

interface LayoutField<Value> {
  schema: z.ZodType<Value, unknown>
  default: Value
}

function layoutField<Value>(schema: z.ZodType<Value, unknown>, defaultValue: Value): LayoutField<Value> {
  return { schema, default: defaultValue }
}

const DEVICE_LAYOUT_FIELDS = {
  zoomFactor: layoutField(z.number().transform(clampZoomFactor).catch(ZOOM_FACTOR_DEFAULT), ZOOM_FACTOR_DEFAULT),
  typographyAdvanced: layoutField(z.boolean().catch(false), false),
  keybindings: layoutField<BindingOverrides>(keybindingsSchema.catch({}), {}),
  sidebarOpen: layoutField(z.boolean().catch(true), true),
  projectPanelOpen: layoutField(z.boolean().catch(false), false),
  splitProjectPanelOpen: layoutField(z.boolean().catch(false), false),
  projectPanelWidth: layoutField<number | null>(z.number().positive().nullable().catch(null), null),
  splitProjectPanelWidth: layoutField<number | null>(z.number().positive().nullable().catch(null), null),
  projectPanelCollapsed: layoutField<Record<ProjectPanelSectionId, boolean>>(
    projectPanelCollapsedSchema.catch(DEFAULT_PROJECT_PANEL_COLLAPSED),
    DEFAULT_PROJECT_PANEL_COLLAPSED,
  ),
  splitProjectPanelCollapsed: layoutField<Record<ProjectPanelSectionId, boolean>>(
    projectPanelCollapsedSchema.catch(DEFAULT_PROJECT_PANEL_COLLAPSED),
    DEFAULT_PROJECT_PANEL_COLLAPSED,
  ),
  sidebarProjectFilter: layoutField<string | null>(z.string().nullable().catch(null), null),
  sidebarHiddenHosts: layoutField<string[]>(
    z.array(z.string()).transform((ids) => [...new Set(ids.filter((id) => id.trim()))]).catch([]),
    [],
  ),
  sidebarPlacesHiddenOnDevice: layoutField<string[]>(z.array(z.string()).catch([]), []),
  lastProject: layoutField<ProjectLocation | null>(projectLocationSchema.nullable().catch(null), null),
  skySceneChoice: layoutField<SkySceneChoice>(z.enum(SKY_SCENE_CHOICES).catch('auto'), 'auto'),
  showsSidebarSky: layoutField(z.boolean().catch(true), true),
  showsDraftMark: layoutField(z.boolean().catch(true), true),
  onboardingCompleted: layoutField(z.boolean().catch(false), false),
  browserCookiePromptDismissed: layoutField(z.boolean().catch(false), false),
}

export type DeviceLayoutKey = keyof typeof DEVICE_LAYOUT_FIELDS
export type DeviceLayout = { [K in DeviceLayoutKey]: (typeof DEVICE_LAYOUT_FIELDS)[K]['default'] }
export const DEVICE_LAYOUT_KEYS: readonly DeviceLayoutKey[] = Object.keys(DEVICE_LAYOUT_FIELDS).filter(
  (key): key is DeviceLayoutKey => Object.hasOwn(DEVICE_LAYOUT_FIELDS, key),
)
export const DEVICE_SETTING_KEYS = Object.keys(DEFAULT_DEVICE_SETTINGS).filter(
  (key): key is keyof DeviceSettings => Object.hasOwn(DEFAULT_DEVICE_SETTINGS, key),
)

export function storedJson<Schema extends z.ZodType>(schema: Schema) {
  return z.string().transform((text, context) => {
    try {
      return JSON.parse(text)
    } catch {
      context.addIssue({ code: 'custom', message: 'not JSON' })
      return z.NEVER
    }
  }).pipe(schema)
}

const storedDeviceSettingsSchema = storedJson(z.looseObject({}).transform((stored) => deviceSettingsSchema.parse({ ...DEFAULT_DEVICE_SETTINGS, ...stored })))

const storedLayoutSchema = storedJson(z.looseObject({}).transform((stored) => {
  const entries = DEVICE_LAYOUT_KEYS.map((key) => {
    const field = DEVICE_LAYOUT_FIELDS[key]
    return [key, stored[key] === undefined ? structuredClone(field.default) : field.schema.parse(stored[key])]
  })
  return Object.fromEntries(entries) as DeviceLayout
}))

function defaultLayout(): DeviceLayout {
  return structuredClone(Object.fromEntries(DEVICE_LAYOUT_KEYS.map((key) => [key, DEVICE_LAYOUT_FIELDS[key].default])) as DeviceLayout)
}

export class DeviceSettingsStore {
  values = $state<DeviceSettings>(structuredClone(DEFAULT_DEVICE_SETTINGS))
  layout = $state<DeviceLayout>(defaultLayout())

  constructor(private readonly storage: Storage = localStorage) {
    const layout = storedLayoutSchema.safeParse(storage.getItem(DEVICE_LAYOUT_KEY))
    if (layout.success) this.layout = layout.data
    const stored = storedDeviceSettingsSchema.safeParse(storage.getItem(DEVICE_SETTINGS_KEY))
    if (stored.success) this.values = stored.data
  }

  set<K extends keyof DeviceSettings>(key: K, value: DeviceSettings[K]): void {
    this.values[key] = deviceSettingsSchema.parse({ ...$state.snapshot(this.values), [key]: value })[key]
    this.save()
  }

  setLayout<K extends DeviceLayoutKey>(key: K, value: DeviceLayout[K]): boolean {
    this.layout[key] = value
    if (key === 'zoomFactor') this.layout.zoomFactor = clampZoomFactor(this.layout.zoomFactor)
    try {
      this.storage.setItem(DEVICE_LAYOUT_KEY, JSON.stringify($state.snapshot(this.layout)))
      return true
    } catch {
      return false
    }
  }

  private save(): void {
    try {
      this.storage.setItem(DEVICE_SETTINGS_KEY, JSON.stringify($state.snapshot(this.values)))
    } catch {}
  }
}
