import { z } from 'zod'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'


interface SessionDeviceView {
  selectedPreviewId: string | null
  names: { [devicePreviewId: string]: string }
}

const STORAGE_KEY = 'solus:device-view:v1'
const PRESENTATION_KEY = 'solus:device-presentation:v1'

export type DevicePresentation = 'phone' | 'flat'
const MAX_SESSIONS = 200

function viewKey(serverId: string, sessionId: string): string {
  return `${serverId}\u0000${sessionId}`
}

const storedViewsSchema = z.array(z.tuple([
  z.string().max(400),
  z.object({
    selectedPreviewId: z.string().max(200).nullable().catch(null),
    names: z.record(z.string().max(200), z.string().max(80)).catch({}),
  }),
])).max(MAX_SESSIONS)

function readStorage(): Map<string, SessionDeviceView> {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return new Map()
    const parsed = storedViewsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? new Map(parsed.data) : new Map()
  } catch {
    return new Map()
  }
}

function readPresentation(): DevicePresentation {
  try {
    return globalThis.localStorage?.getItem(PRESENTATION_KEY) === 'flat' ? 'flat' : 'phone'
  } catch {
    return 'phone'
  }
}

export class DeviceViewState {
  presentation = $state<DevicePresentation>(readPresentation())

  private readonly views = new SvelteMap<string, SessionDeviceView>(readStorage())
  private readonly runAppShown = new SvelteSet<string>()
  private readonly surfaceSelections = new SvelteMap<string, string>()

  isShowingRunApp(serverId: string): boolean {
    return this.runAppShown.has(serverId)
  }

  showRunApp(serverId: string, shown: boolean): void {
    if (shown) this.runAppShown.add(serverId)
    else this.runAppShown.delete(serverId)
  }

  setPresentation(presentation: DevicePresentation): void {
    this.presentation = presentation
    try {
      globalThis.localStorage?.setItem(PRESENTATION_KEY, presentation)
    } catch {
    }
  }

  selected(serverId: string, sessionId: string): string | null {
    return this.views.get(viewKey(serverId, sessionId))?.selectedPreviewId ?? null
  }

  selectedInSurface(surfaceId: string): string | null {
    return this.surfaceSelections.get(surfaceId) ?? null
  }

  selectInSurface(surfaceId: string, devicePreviewId: string): void {
    this.surfaceSelections.set(surfaceId, devicePreviewId)
  }

  name(serverId: string, sessionId: string, devicePreviewId: string): string | undefined {
    return this.views.get(viewKey(serverId, sessionId))?.names[devicePreviewId]
  }

  select(serverId: string, sessionId: string, devicePreviewId: string): void {
    const view = this.views.get(viewKey(serverId, sessionId))
    if (view?.selectedPreviewId === devicePreviewId) return
    this.views.set(viewKey(serverId, sessionId), { selectedPreviewId: devicePreviewId, names: view?.names ?? {} })
    this.persist()
  }

  rename(serverId: string, sessionId: string, devicePreviewId: string, name: string): void {
    const view = this.views.get(viewKey(serverId, sessionId)) ?? { selectedPreviewId: null, names: {} }
    const names = { ...view.names }
    const trimmed = name.trim().slice(0, 80)
    if (trimmed) names[devicePreviewId] = trimmed
    else delete names[devicePreviewId]
    this.views.set(viewKey(serverId, sessionId), { ...view, names })
    this.persist()
  }

  private persist(): void {
    try {
      const entries = [...this.views.entries()].slice(-MAX_SESSIONS)
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(entries))
    } catch {
    }
  }
}

export const deviceViewState = new DeviceViewState()

export function openRunApp(shell: { openDevices(sessionId?: string, serverId?: string): void }, serverId: string, sessionId?: string): void {
  deviceViewState.showRunApp(serverId, true)
  shell.openDevices(sessionId, serverId)
}
