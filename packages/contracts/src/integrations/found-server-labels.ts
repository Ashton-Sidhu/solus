import type { ConfigFileKind, FoundPlace, FoundServer, FoundUnsupportedReason, IntegrationFoundChange } from '../integration-types'
import { commandLineText } from './command-server'
import type { FoundPortPlace } from './local-servers'


const FILE_LABELS = {
  'mcp-json': 'Project .mcp.json',
  'claude-json': 'Claude Code',
  'codex-config': 'Codex',
  'antigravity-config': 'Google Antigravity',
  cursor: 'Cursor',
  vscode: 'VS Code',
  'claude-desktop': 'Claude Desktop',
} satisfies Record<ConfigFileKind, string>

export function configFileLabel(file: ConfigFileKind): string {
  return FILE_LABELS[file]
}

export function foundUnsupportedText(reason: FoundUnsupportedReason): string {
  switch (reason) {
    case 'sse': return 'It uses the HTTP+SSE transport, which MCP deprecated.'
    case 'expansion': return 'It uses a placeholder in a command, argument, folder, or address. Enter those fields directly.'
    case 'not-allowed': return 'Only an administrator of this host can add commands or use host environment references.'
    case 'invalid': return 'Solus cannot read this entry as an MCP server.'
  }
}

const SOURCE_ORDER: Array<ConfigFileKind | 'port'> = ['claude-json', 'codex-config', 'antigravity-config', 'mcp-json', 'cursor', 'vscode', 'claude-desktop', 'port']

function fileLoader(place: FoundPlace): string {
  switch (place.file) {
    case 'claude-json': return place.scope === 'project' ? 'Claude loads it outside Solus only' : 'Claude loads it'
    case 'mcp-json': return 'Claude loads it'
    case 'codex-config': return 'Codex loads it'
    case 'antigravity-config': return 'Antigravity loads it'
    default: return 'No agent loads it'
  }
}

export interface FoundSource {
  kind: ConfigFileKind | 'port'
  label: string
  isTurnedOff: boolean
}

export class FoundServerLabels {
  constructor(private readonly server: FoundServer, private readonly hostLabel: string) {}

  get target(): string {
    const transport = this.server.transport
    if (!transport) return ''
    return transport.kind === 'stdio' ? commandLineText(transport) : transport.url
  }

  get places(): string {
    return this.server.foundIn.map((place) => place.kind === 'port' ? portPlaceText(place, this.hostLabel) : `${configFileLabel(place.file)} (${place.path})`).join(', ')
  }

  get port(): FoundPortPlace | null {
    return this.server.foundIn.find((place): place is FoundPortPlace => place.kind === 'port') ?? null
  }

  get portIdentity(): string | null {
    const port = this.port
    if (!port) return null
    const info = port.serverInfo
    const said = info ? `It says it is ${info.title ?? info.name}${info.version ? ` ${info.version}` : ''}.` : 'It answered as an MCP server but did not say its name.'
    return `${said} Solus did not verify this: any program on this host can answer on a port.`
  }

  get sources(): FoundSource[] {
    const rank = (place: FoundServer['foundIn'][number]) => SOURCE_ORDER.indexOf(place.kind === 'port' ? 'port' : place.file)
    return [...this.server.foundIn].sort((a, b) => rank(a) - rank(b)).map((place) => place.kind === 'port'
      ? { kind: 'port', label: portPlaceText(place, this.hostLabel), isTurnedOff: false }
      : { kind: place.file, label: [configFileLabel(place.file), place.path, place.turnedOff ? 'turned off' : fileLoader(place)].join(' · '), isTurnedOff: place.turnedOff === true })
  }

  get missingProgram(): string | null {
    const transport = this.server.transport
    return this.server.commandMissing && transport?.kind === 'stdio' ? `This host does not have the program ${transport.command}. Install it before you start the server.` : null
  }

  get state(): string {
    switch (this.server.state) {
      case 'new': return 'Not added'
      case 'added': return 'Added'
      case 'changed': return 'Changed in the file'
      case 'unsupported': return this.server.unsupported === 'not-allowed' ? 'Administrators only' : 'Not supported'
    }
  }

  get unsupported(): string | null {
    return this.server.state === 'unsupported' && this.server.unsupported ? foundUnsupportedText(this.server.unsupported) : null
  }

  get fileValues(): string | null {
    const { transport, valuesInFile } = this.server
    if (!transport || valuesInFile.length === 0) return null
    if (transport.kind === 'http') return 'Use the Authorization header in the file as your key'
    if (transport.kind !== 'stdio') return null
    if (!transport.envNames.every((name) => valuesInFile.includes(name))) return null
    return `Use the values of ${transport.envNames.join(', ')} in the file`
  }
}

function portPlaceText(place: FoundPortPlace, hostLabel: string): string {
  return [`Port ${place.port} on ${hostLabel}`, place.processName, place.checkout].filter(Boolean).join(' · ')
}

export const NOT_RUNNING_LABEL = 'Not running'

export function notRunningText(name: string, hostLabel: string): string {
  return `${name} is not running on ${hostLabel}. Start it, and its tools show here.`
}

export function projectOnlyLabel(projectName: string): string {
  return `Only in ${projectName}`
}

export function projectCommandWarning(projectName: string): string {
  return `This command comes from a file in the repository ${projectName}. Read it before you add it.`
}

export interface FoundFileAction {
  place: FoundPlace
  change: IntegrationFoundChange
  label: string
}

function placeTool(place: FoundPlace): string {
  return place.file === 'mcp-json' ? 'Claude Code' : configFileLabel(place.file)
}

export function removablePlaces(server: FoundServer): FoundPlace[] {
  return server.foundIn.filter((place): place is FoundPlace => place.kind === 'file' && place.canDelete === true)
}

export function foundFileActions(server: FoundServer): FoundFileAction[] {
  const actions: FoundFileAction[] = []
  for (const place of server.foundIn) {
    if (place.kind !== 'file' || !place.canTurnOff) continue
    const change = place.turnedOff ? 'turn-on' : 'turn-off'
    actions.push({ place, change, label: `${change === 'turn-on' ? 'Turn on' : 'Turn off'} in ${placeTool(place)}` })
  }
  for (const place of removablePlaces(server)) {
    actions.push({ place, change: 'delete', label: `Delete from ${place.file === 'mcp-json' ? '.mcp.json' : configFileLabel(place.file)}` })
  }
  return actions
}

export function foundDeleteQuestion(name: string, place: FoundPlace): string {
  return `Delete ${name} from ${place.path}? ${placeTool(place)} no longer loads it.`
}

export const FOUND_FOOTER_TEXT = 'Entries come from agent config files and local ports. Several ports can lead to the same server.'

export const NO_FOUND_SERVERS_TEXT = 'No MCP servers were found in the config files of this host or running on it.'

export const ALL_FOUND_ADDED_TEXT = 'Every MCP server on this host is in Solus. You find them under Installed.'

export function portScanUnavailableText(reason: string): string {
  return `Solus cannot look for MCP servers that run on this host. ${reason}`
}
