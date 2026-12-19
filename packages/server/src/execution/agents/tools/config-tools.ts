import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { HOST_CONFIG_AGENT_HIDDEN_KEYS, HOST_CONFIG_KEYS, agentHostConfigPatchSchema } from '@solus/contracts/host-config'
import type { HostConfigSnapshot } from '@solus/contracts/host-config'
import {
  deviceConfigureRequestSchema,
  sshDeviceHostConfigsSchema,
  type DeviceConfigureRequest,
  type DeviceSettingsState,
  type DeviceState,
  type SshDeviceHostConfig,
} from '@solus/contracts/device-types'
import { DEFAULT_PERSONAL_SETTINGS, PERSONAL_SETTING_SCHEMAS, personalSettingsDocumentSchema, type PersonalSettingsDocument } from '@solus/contracts/settings'
import { THEME_GUIDE } from '@solus/contracts/theme-css'
import {
  AGENT_PROFILE_MAX_ENTRIES,
  AGENT_PROFILE_MAX_FILE_BYTES,
  agentProfileEntrySchema,
  agentProfileFrom,
  agentProfileKeySchema,
  isAgentProfilePath,
  type AgentProfile,
  type AgentProfileEntry,
  type AgentProfileFileEntry,
  type AgentProfileKey,
} from '@solus/contracts/agent-profile'
import { agentDeviceSettingsPatchSchema, type AgentPersonalReply, type AgentPersonalRequest } from '@solus/contracts/agent-personal-request'
import { seatProviderSchema } from '@solus/contracts/seats'
import type { AgentTool, AgentToolResult } from './agent-tool'
import { toolActionRefusal, requireToolPrincipal } from '../../../admission/workspace-tool-authority'
import { startsAtHome } from '../../../files/host-path'
import { getHostConfig, setHostConfig } from '../../../host/settings'
import { projectsBaseDirectoryFor } from '../../../workspace'

const AGENT_VISIBLE_HOST_KEYS = HOST_CONFIG_KEYS.filter((key) => !HOST_CONFIG_AGENT_HIDDEN_KEYS.includes(key))

const hostPatchSchema = agentHostConfigPatchSchema.extend({
  projectsBaseDirectory: z.string().trim().max(1024)
    .refine((path) => !path.includes('\0') && (path === '' || isAbsolute(path) || startsAtHome(path)), 'Use an absolute or home-relative path on this host, or an empty string to reset.')
    .optional().describe('The Projects folder on this host for new projects and clones. Use an absolute path or a path starting at ~. An empty string restores the host default.'),
})

const deviceManagerPatchSchema = deviceConfigureRequestSchema.omit({ onboardingCompleted: true }).extend({ sshHosts: sshDeviceHostConfigsSchema.optional().describe('The SSH device hosts: other machines whose devices this host reaches over SSH. The list replaces the current list.') }).strict()

const [, skillEntrySchema, integrationEntrySchema] = agentProfileEntrySchema.options

const profileChangeSchema = z.object({
  set: z.array(z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('file'),
      provider: seatProviderSchema,
      path: z.string().min(1).max(512),
      content: z.string(),
      executable: z.boolean().optional(),
    }).strict(),
    skillEntrySchema,
    integrationEntrySchema,
  ])).max(AGENT_PROFILE_MAX_ENTRIES).default([]),
  remove: z.array(agentProfileKeySchema).max(AGENT_PROFILE_MAX_ENTRIES).default([]),
}).strict().transform((change, context): ProfileChange | null => {
  const entries: AgentProfileEntry[] = []
  for (const [index, candidate] of change.set.entries()) {
    if (candidate.kind !== 'file') {
      entries.push(candidate)
      continue
    }
    if (!isAgentProfilePath(candidate.provider, candidate.path)) {
      context.addIssue({ code: 'custom', path: ['set', index, 'path'], message: `${candidate.path} is not a file inside a ${candidate.provider} profile folder (skills, agents, commands, or prompts).` })
      return z.NEVER
    }
    const bytes = Buffer.from(candidate.content, 'utf8')
    if (bytes.byteLength > AGENT_PROFILE_MAX_FILE_BYTES) {
      context.addIssue({ code: 'custom', path: ['set', index], message: `A profile file holds at most ${AGENT_PROFILE_MAX_FILE_BYTES} bytes.` })
      return z.NEVER
    }
    const file: AgentProfileFileEntry = {
      kind: 'file',
      provider: candidate.provider,
      path: candidate.path,
      contentBase64: bytes.toString('base64'),
      hash: createHash('sha256').update(bytes).digest('hex'),
    }
    if (candidate.executable !== undefined) file.executable = candidate.executable
    entries.push(file)
  }
  if (entries.length === 0 && change.remove.length === 0) return null
  return { set: agentProfileFrom(entries), reset: change.remove }
})

interface ProfileChange {
  set: AgentProfile
  reset: AgentProfileKey[]
}

const updateConfigInputSchema = z.object({
  host: hostPatchSchema.optional().describe("This machine's settings."),
  deviceManager: deviceManagerPatchSchema.optional().describe('The device manager. `sshHosts` replaces the whole SSH device host list.'),
  personal: personalSettingsDocumentSchema.optional().describe('The settings of the person this session works for.'),
  profile: profileChangeSchema.optional().describe("The person's agent profile: entries to set, keys to remove."),
  device: agentDeviceSettingsPatchSchema.optional().describe('The client device that started this turn. `keybindings` replaces the whole override map.'),
}).strict()

type Sections = z.output<typeof updateConfigInputSchema>
type SectionName = keyof Sections

function listedSchema(schema: z.ZodType): z.ZodType {
  return z.fromJSONSchema(z.toJSONSchema(schema, { io: 'input', override: ({ jsonSchema }) => { delete jsonSchema.default } }))
}

export interface PersonalAnswer {
  reply: AgentPersonalReply
  fromTurnClient: boolean
}

export interface ConfigToolHost {
  hostConfigChanged(snapshot: HostConfigSnapshot): void
  projectsBaseDirectoryChanged(): void
  deviceManager: {
    settings(): DeviceSettingsState
    configure(request: DeviceConfigureRequest): Promise<DeviceState>
    saveSshHosts(hosts: SshDeviceHostConfig[]): Promise<DeviceState>
  }
  personal(sessionId: string | undefined, request: AgentPersonalRequest): Promise<PersonalAnswer>
}

type ChangedKeys = { [K in SectionName]?: string[] }

function keysOf(section: Sections[Exclude<SectionName, 'profile'>]): string[] {
  return section ? Object.keys(section) : []
}

class HostConfigOwner {
  constructor(private readonly host: ConfigToolHost | null) {}

  read() {
    const { config } = getHostConfig()
    return {
      ...Object.fromEntries(AGENT_VISIBLE_HOST_KEYS.map((key) => [key, config[key]])),
      ...projectsBaseDirectoryFor(requireToolPrincipal()),
    }
  }

  write(patch: Sections['host']): string[] {
    const keys = keysOf(patch)
    if (patch && keys.length > 0) {
      const { projectsBaseDirectory, ...config } = patch
      const snapshot = setHostConfig(config, projectsBaseDirectory)
      if (Object.keys(config).length > 0) this.host?.hostConfigChanged(snapshot)
      if (projectsBaseDirectory !== undefined) this.host?.projectsBaseDirectoryChanged()
    }
    return keys
  }
}

class DeviceManagerOwner {
  constructor(private readonly manager: ConfigToolHost['deviceManager']) {}

  read(): Omit<DeviceSettingsState, 'onboardingCompleted'> {
    const { enabled, agentAccessEnabled, autoShowAgentDevices, sshHosts } = this.manager.settings()
    return { enabled, agentAccessEnabled, autoShowAgentDevices, sshHosts }
  }

  async write(patch: Sections['deviceManager']): Promise<string[]> {
    if (!patch) return []
    const { sshHosts, ...switches } = patch
    if (Object.keys(switches).length > 0) await this.manager.configure(switches)
    if (sshHosts) await this.manager.saveSshHosts(sshHosts)
    return keysOf(patch)
  }
}

type PersonView = ReturnType<PersonOwner['view']>
type PersonWrite = { ok: true; changed: ChangedKeys; view: PersonView } | { ok: false; error: string }

class PersonOwner {
  constructor(
    private readonly ask: ConfigToolHost['personal'],
    private readonly sessionId: string | undefined,
  ) {}

  async read(): Promise<PersonView> {
    return this.view(await this.ask(this.sessionId, {}))
  }

  async write({ personal, profile, device }: Pick<Sections, 'personal' | 'profile' | 'device'>): Promise<PersonWrite | null> {
    const request: AgentPersonalRequest = {}
    const changed: ChangedKeys = {}
    if (personal && keysOf(personal).length > 0) {
      request.settings = personal
      changed.personal = keysOf(personal)
    }
    if (profile) {
      request.profile = profile
      changed.profile = [...Object.keys(profile.set), ...profile.reset]
    }
    if (device && keysOf(device).length > 0) {
      request.device = device
      changed.device = keysOf(device)
    }
    if (Object.keys(changed).length === 0) return null
    const answer = await this.ask(this.sessionId, request)
    if (!answer.reply.ok) return { ok: false, error: answer.reply.error }
    return { ok: true, changed, view: this.view(answer) }
  }

  view(answer: PersonalAnswer) {
    const { reply } = answer
    if (!reply.ok) return { personal: { unavailable: reply.error }, profile: { unavailable: reply.error }, device: { unavailable: reply.error } }
    return {
      personal: reply.settings,
      profile: Object.fromEntries(reply.profile.map((entry) => [entry.kind === 'file' ? `file:${entry.provider}/${entry.path}` : entry.kind === 'skill' ? `skill:${entry.name}` : `integration:${entry.slug}`, entry])),
      device: !answer.fromTurnClient
        ? { unavailable: 'The client that started this turn is not connected; another client answered.' }
        : reply.device ?? { unavailable: 'The client that started this turn keeps no device settings an agent can change.' },
    }
  }
}

const NO_PERSON = 'Personal settings are not available on this host.'

class AgentSettings {
  private readonly hostConfig: HostConfigOwner
  private readonly deviceManager: DeviceManagerOwner | null
  private readonly person: PersonOwner | null

  constructor(host: ConfigToolHost | null, sessionId: string | undefined) {
    this.hostConfig = new HostConfigOwner(host)
    this.deviceManager = host ? new DeviceManagerOwner(host.deviceManager) : null
    this.person = host ? new PersonOwner((session, request) => host.personal(session, request), sessionId) : null
  }

  async read() {
    const person = this.person ? await this.person.read() : { personal: { unavailable: NO_PERSON }, profile: { unavailable: NO_PERSON }, device: { unavailable: NO_PERSON } }
    return { host: this.hostConfig.read(), deviceManager: this.deviceManager?.read() ?? null, ...person, withheldKeys: { host: HOST_CONFIG_AGENT_HIDDEN_KEYS } }
  }

  async write(sections: Sections): Promise<AgentToolResult> {
    const namesPerson = keysOf(sections.personal).length > 0 || Boolean(sections.profile) || keysOf(sections.device).length > 0
    if ((!this.person && namesPerson) || (!this.deviceManager && keysOf(sections.deviceManager).length > 0)) {
      return { ok: false, text: 'Device and personal settings are not available on this host.' }
    }
    const person = await this.person?.write(sections) ?? null
    if (person && !person.ok) return { ok: false, text: person.error }
    const changed: ChangedKeys = { ...person?.changed }
    const hostKeys = this.hostConfig.write(sections.host)
    if (hostKeys.length > 0) changed.host = hostKeys
    const deviceManagerKeys = await this.deviceManager?.write(sections.deviceManager) ?? []
    if (deviceManagerKeys.length > 0) changed.deviceManager = deviceManagerKeys
    if (Object.keys(changed).length === 0) return { ok: false, text: 'Name at least one setting to change.' }
    const result = { changed, host: this.hostConfig.read(), deviceManager: this.deviceManager?.read() ?? null }
    if (person) Object.assign(result, person.view)
    return { ok: true, text: JSON.stringify(result) }
  }
}

let toolHost: ConfigToolHost | null = null

export function setConfigToolHost(next: ConfigToolHost): void {
  toolHost = next
}

const SECTION_NAMES = ['host', 'deviceManager', 'personal', 'profile', 'device'] as const satisfies readonly SectionName[]

const readConfigFields = {
  schema: z.enum(SECTION_NAMES).optional().describe("Instead of the values, the keys of this section that solus_config_update takes, with each key's allowed values."),
}

export const readConfigAgentTool: AgentTool<typeof readConfigFields> = {
  name: 'solus_config_read',
  description:
    "Read Solus settings in five sections: `host` (this machine: Projects folder, tool availability, restart continuation, review warming, retention, analytics consent), `deviceManager` (simulators, emulators, and phones, and the SSH device hosts), `personal` (the settings of the person this session works for: models, permission mode, review, instructions, source control writing, appearance, and the rest), `profile` (their agent profile: provider files such as subagents and commands, skills, and MCP servers; a file shows its path, size, and hash, not its content), and `device` (the client device that started this turn: voice, editor and terminal, font smoothing and overrides, zoom, keybindings, analytics consent). solus_config_update changes any of them. With `schema`, read what one section accepts before you change it.",
  inputFields: readConfigFields,
  requiresApproval: false,
  execute: async (input, context) => {
    const parsed = z.object(readConfigFields).parse(input)
    // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- Zod names an object schema's fields `shape`.
    if (parsed.schema) return { ok: true, text: JSON.stringify(z.toJSONSchema(listedSchema(updateConfigInputSchema.shape[parsed.schema]))) }
    return { ok: true, text: JSON.stringify(await new AgentSettings(toolHost, context.sessionId()).read()) }
  },
}

export const updateConfigAgentTool: AgentTool = {
  name: 'solus_config_update',
  description:
    "Change Solus settings. Pass any of `host`, `deviceManager`, `personal`, `profile`, and `device`. All but `profile` take only the keys to change, as solus_config_read with `schema` lists them; keys not named keep their value. `profile` takes entries to `set` (a file by its text) and keys to `remove`. A personal or profile change is applied on the person's connected Solus client and syncs from there; a `device` change applies only on the client that started this turn and never syncs. Every key is checked before any is written.",
  inputFields: Object.fromEntries(SECTION_NAMES.map((name) => [name, z.looseObject({}).optional()])),
  requiresApproval: false,
  execute: async (input, context) => {
    const parsed = updateConfigInputSchema.safeParse(input)
    if (parsed.success) {
      const refusal = parsed.data.host || parsed.data.deviceManager
        ? await toolActionRefusal('solus_config_update', requireToolPrincipal(), 'host.admin', null)
        : null
      if (refusal) return { ok: false, text: refusal }
      return new AgentSettings(toolHost, context.sessionId()).write(parsed.data)
    }
    const issue = parsed.error.issues[0]
    return { ok: false, text: `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid value'}` }
  },
}

export const readThemeAgentTool: AgentTool = {
  name: 'solus_theme_read',
  description:
    "Read how to restyle Solus itself: its color tokens, its stable CSS selectors, and the person's current `themeMode`, `colorTheme`, and `themeCss`. Call it before you change the theme CSS with solus_theme_update, and only when the person asks to change how Solus looks.",
  inputFields: {} as const,
  requiresApproval: false,
  execute: async (_input, context) => {
    if (!toolHost) return { ok: true, text: JSON.stringify({ current: { unavailable: NO_PERSON }, guide: THEME_GUIDE }) }
    const { reply } = await toolHost.personal(context.sessionId(), {})
    const current = reply.ok
      ? { themeMode: reply.settings.themeMode ?? DEFAULT_PERSONAL_SETTINGS.themeMode, colorTheme: reply.settings.colorTheme ?? DEFAULT_PERSONAL_SETTINGS.colorTheme, themeCss: reply.settings.themeCss ?? '' }
      : { unavailable: reply.error }
    return { ok: true, text: JSON.stringify({ current, guide: THEME_GUIDE }) }
  },
}

export const updateThemeAgentTool: AgentTool = {
  name: 'solus_theme_update',
  description:
    "Change how Solus looks, only when the person asks. `appearance`: light, dark, or system. `colorTheme`: the color theme of the light and of the dark appearance, solus or kyoto. `css` replaces their custom theme CSS (solus_theme_read first; empty removes it). It syncs to all their clients.",
  inputFields: {
    appearance: PERSONAL_SETTING_SCHEMAS.themeMode.optional(),
    colorTheme: PERSONAL_SETTING_SCHEMAS.colorTheme.optional(),
    css: PERSONAL_SETTING_SCHEMAS.themeCss.optional(),
  },
  requiresApproval: false,
  execute: async ({ appearance, colorTheme, css }, context) => {
    if (appearance === undefined && colorTheme === undefined && css === undefined) return { ok: false, text: 'Name appearance, colorTheme, css, or more than one.' }
    if (!toolHost) return { ok: false, text: NO_PERSON }
    const settings: PersonalSettingsDocument = {}
    if (appearance !== undefined) settings.themeMode = appearance
    if (colorTheme !== undefined) settings.colorTheme = colorTheme
    if (css !== undefined) settings.themeCss = css
    const { reply } = await toolHost.personal(context.sessionId(), { settings })
    if (!reply.ok) return { ok: false, text: reply.error }
    return { ok: true, text: JSON.stringify({ themeMode: reply.settings.themeMode ?? DEFAULT_PERSONAL_SETTINGS.themeMode, colorTheme: reply.settings.colorTheme ?? DEFAULT_PERSONAL_SETTINGS.colorTheme, themeCssCharacters: (reply.settings.themeCss ?? '').length }) }
  },
}
