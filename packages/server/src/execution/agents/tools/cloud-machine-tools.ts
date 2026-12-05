import { z } from 'zod'
import { generateMachineName } from '@solus/contracts/machine-name'
import {
  cloudMachinePackagesProblem,
  readCloudMachineAnswer,
  type CloudMachineAsk,
  type CloudMachineChoice,
  type CloudMachineOrganization,
} from '@solus/contracts/cloud-machine-card'
import {
  MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH,
  createManagedHostResponseSchema,
  directoryResponseSchema,
  enrollmentTicketResponseSchema,
  formatLinkCode,
  managedHostIdleTimeoutSchema,
  managedHostRestartResponseSchema,
  managedHostSpecResponseSchema,
  managedHostStartResponseSchema,
  managedHostStopResponseSchema,
  uplinkErrorBodySchema,
  type CreateManagedHostRequest,
  type DelegationScope,
  type DirectoryHost,
  type DirectoryResponse,
  type ManagedHostCatalog,
  type ManagedHostSpecChangeRequest,
} from '@solus/contracts/uplink'
import { workspaceToolAuthority } from '../../../admission/workspace-tool-authority'
import { LOCAL_ORGANIZATION_ID, isHostOwner } from '../../../admission/principal'
import { organizationOfSession } from '../../../data/sessions/session-records'
import type { AccountReads } from '../../../connection-credentials/account-reads'
import { isSshAuthFailure, type SshClient, type SshTarget } from '../../../platform/ssh'
import { resolveSshTarget } from '../../../remote-machines/ssh-targets'
import { checkIdentityFile } from '../../../remote-machines/identity-file'
import { answerToolQuestionWith } from '../../sessions/input-requests'
import type { AgentTool, AgentToolContext, AgentToolResult } from './agent-tool'


export interface CloudMachineToolsDeps {
  reads: Pick<AccountReads, 'fetch'>
  holders: () => Array<{ userId: string; scope: DelegationScope }>
  thisHost: () => { hostId: string | null; installationId: string }
  listing?: { timeoutMs: number; pollMs: number }
  ssh: Pick<SshClient, 'run' | 'resolvesToThisMachine'>
  accountOrigin: () => string | null
}

let deps: CloudMachineToolsDeps | null = null
export function setCloudMachineTools(next: CloudMachineToolsDeps | null): void { deps = next }

const LISTING = { timeoutMs: 30_000, pollMs: 2_000 }

export const SIGN_IN = 'Sign in to Solus to manage cloud machines and organizations.'
export const DECLINED = 'The person declined. Do not ask again unless they ask you to.'

export interface CloudPerson {
  userId: string
  scope: DelegationScope
  organizationId: string | null
}

function personOf(turnOrganizationId: string | null): CloudPerson | null {
  const principal = workspaceToolAuthority()
  if (!principal || !deps) return null
  const held = deps.holders()
  const holds = (userId: string, organizationId: string | null) => held.some((holder) => holder.userId === userId
    && (organizationId === null ? holder.scope === 'personal' : holder.scope !== 'personal' && holder.scope.organizationId === organizationId))
  if (principal.kind === 'org-member') {
    if (!holds(principal.userId, principal.organizationId)) return null
    return { userId: principal.userId, scope: { organizationId: principal.organizationId }, organizationId: principal.organizationId }
  }
  if (principal.kind !== 'owner') return null
  const owner = held.find((holder) => holder.scope === 'personal')
  if (!owner) return null
  const scope: DelegationScope = turnOrganizationId && holds(owner.userId, turnOrganizationId) ? { organizationId: turnOrganizationId } : 'personal'
  return { userId: owner.userId, scope, organizationId: turnOrganizationId }
}

export const isCloudPersonOffered = (): boolean => personOf(null) !== null

export async function cloudPerson(context: AgentToolContext): Promise<CloudPerson | null> {
  const sessionId = context.sessionId()
  const organizationId = sessionId ? await organizationOfSession(sessionId) : LOCAL_ORGANIZATION_ID
  return personOf(organizationId === LOCAL_ORGANIZATION_ID ? null : organizationId)
}

export async function personalPerson(context: AgentToolContext): Promise<CloudPerson | null> {
  const person = await cloudPerson(context)
  if (!person || person.scope === 'personal') return person
  return deps?.holders().some((holder) => holder.userId === person.userId && holder.scope === 'personal') ? { ...person, scope: 'personal' } : null
}

export const thisHostId = (): string | null => deps?.thisHost().hostId ?? null

export type CloudAnswer<T> = { ok: true; value: T } | { ok: false; status: number | null; text: string; body?: unknown }

function refusalText(status: number, code: string | null, message: string | null): string {
  switch (code) {
    case 'acting_host_is_target':
      return 'A host cannot change, stop, restart, or delete itself. Do it from another host, or in Settings → Machines.'
    case 'outside_delegation':
      return 'This host acts for you only in another organization. Do it from a session of that organization, or in Settings → Machines.'
    case 'not_a_member':
      return message?.includes('owner') ? 'Only an organization owner can do this.' : 'You are not a member of this organization.'
    case 'not_settings_manager':
      return 'Only an organization owner can change its settings.'
    case 'organization_not_found':
      return 'Solus Cloud does not know this organization.'
    case 'host_not_found':
      return 'Solus Cloud does not know this host. Call list_hosts to see the hosts.'
    case 'refused_by_host_policy':
      return 'This organization\'s owners turned cloud hosts off. read_organization_policy shows its rules.'
    case 'managed_hosts_not_configured':
      return 'Solus Cloud cannot make cloud machines for this organization yet.'
    case 'rate_limited':
      return 'Too many tries. Wait a minute and try again.'
    case 'invalid_request':
      return `Solus Cloud refused the request${message ? `: ${message}` : ''}.`
    case 'managed_provisioning_failed':
      return 'Solus Cloud could not finish the change. Call the same tool again to finish it.'
    case 'unauthorized':
      return SIGN_IN
    default:
      return `Solus Cloud refused the request (${code ?? `HTTP ${status}`}${message ? `: ${message}` : ''}).`
  }
}

export async function cloudRequest<T>(
  person: CloudPerson,
  path: string,
  schema: z.ZodType<T>,
  init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
): Promise<CloudAnswer<T>> {
  if (!deps) return { ok: false, status: null, text: SIGN_IN }
  const request: RequestInit = { method: init.method ?? 'GET' }
  if (init.body !== undefined) {
    request.body = JSON.stringify(init.body)
    request.headers = { 'content-type': 'application/json' }
  }
  const response = await deps.reads.fetch(person.userId, person.scope, path, request)
  if ('refused' in response) return { ok: false, status: null, text: response.refused === 'NO_DELEGATION' ? SIGN_IN : response.message }
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    const refusal = uplinkErrorBodySchema.safeParse(body)
    return { ok: false, status: response.status, body, text: refusalText(response.status, refusal.success ? refusal.data.error : null, refusal.success ? refusal.data.message ?? null : null) }
  }
  const parsed = schema.safeParse(body)
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, status: response.status, text: 'Solus Cloud gave an answer that this host cannot read. Update Solus, then try again.' }
}

export const readDirectory = (person: CloudPerson) => cloudRequest(person, '/v1/hosts', directoryResponseSchema)

export const failed = (text: string): AgentToolResult => ({ ok: false, text })
export const answered = <T>(value: T): AgentToolResult => ({ ok: true, text: JSON.stringify(value) })

export const organizationsOf = (directory: DirectoryResponse): CloudMachineOrganization[] =>
  directory.workspaces.map((workspace) => ({ id: workspace.organizationId, name: workspace.label }))

export function chosenOrganization(person: CloudPerson, organizations: CloudMachineOrganization[], named: string | undefined): { organization: CloudMachineOrganization | null } | { problem: string } {
  const name = named?.trim().toLowerCase()
  if (name) {
    const organization = organizations.find((each) => each.id.toLowerCase() === name || each.name.toLowerCase() === name)
    return organization ? { organization } : { problem: `You have no organization "${named?.trim()}". Your organizations: ${organizationNames(organizations)}.` }
  }
  const turn = organizations.find((organization) => organization.id === person.organizationId)
  return { organization: turn ?? (organizations.length === 1 ? organizations[0]! : null) }
}

export const organizationNames = (organizations: CloudMachineOrganization[]): string => organizations.map((organization) => organization.name).join(', ') || 'none'

async function askOnCard(context: AgentToolContext, ask: CloudMachineAsk): Promise<Record<string, string> | null> {
  const questionId = `cloud-machine-${crypto.randomUUID()}`
  const answers = await new Promise<Record<string, string> | null>((answer) => {
    const stopped = (): void => { stop(); answer(null) }
    const stop = answerToolQuestionWith(questionId, (values) => {
      context.abortSignal.removeEventListener('abort', stopped)
      answer(values)
    })
    if (context.abortSignal.aborted) { stopped(); return }
    context.abortSignal.addEventListener('abort', stopped, { once: true })
    const header = ask.mode === 'create' ? 'Create a cloud machine' : ask.mode === 'edit' ? 'Change a cloud machine' : 'Join a machine'
    context.emit({
      type: 'question_request',
      questionId,
      kind: 'cloud-machine',
      cloudMachine: ask,
      questions: [{ header, question: ask.reason, options: [], multiSelect: false }],
    })
  })
  context.emit({ type: 'permission_resolved', questionId })
  return answers
}

export async function choiceOnCard(context: AgentToolContext, ask: CloudMachineAsk): Promise<CloudMachineChoice | AgentToolResult> {
  const answers = await askOnCard(context, ask)
  if (!answers) return failed('The run stopped before the person chose. Nothing was changed.')
  const answer = readCloudMachineAnswer(ask, answers)
  if (!answer) return failed('The card gave an answer that is not one of its choices. Nothing was changed; call the tool again if the person still wants it.')
  if (answer.status === 'declined') return answered({ changed: false, declined: true, note: DECLINED })
  return answer.choice
}

export const isThisHost = (host: DirectoryHost): boolean => {
  const self = deps?.thisHost()
  return !!self && (host.hostId === self.hostId || host.installationId === self.installationId)
}

export const machineFacts = (host: DirectoryHost) => ({
  id: host.hostId,
  installationId: host.installationId,
  name: host.label,
  organizationIds: host.organizationIds,
  madeBySolus: host.hasManagedCompute === true,
  state: host.managedState ?? null,
  isThisHost: isThisHost(host),
})

export const NOT_THIS_HOST = 'This is the host that runs this session. A host never changes, stops, restarts, updates, or deletes itself: it would end this turn. Do it from another host, or in Settings → Machines.'

export const namesThisHost = (named: string): boolean => {
  const self = deps?.thisHost()
  return !!self && (named.trim() === self.hostId || named.trim() === self.installationId)
}

async function namedHost(person: CloudPerson, named: string, rules: { kind?: DirectoryHost['kind']; mayBeThisHost: boolean }): Promise<{ host: DirectoryHost; directory: DirectoryResponse } | AgentToolResult> {
  const name = named.trim()
  if (!rules.mayBeThisHost && namesThisHost(name)) return failed(NOT_THIS_HOST)
  const directory = await readDirectory(person)
  if (!directory.ok) return failed(directory.text)
  const lower = name.toLowerCase()
  const matches = directory.value.hosts.filter((host) => (!rules.kind || host.kind === rules.kind) && (host.hostId === name || host.installationId === name || host.label.toLowerCase() === lower))
  const kind = rules.kind === 'cloud' ? 'cloud machine' : rules.kind === 'personal' ? 'personal host' : 'host'
  if (matches.length === 0) return failed(`No ${kind} is named "${name}". Call list_hosts to see the hosts.`)
  if (matches.length > 1) return failed(`Several hosts are named "${name}". Give the id from list_hosts.`)
  const host = matches[0]!
  if (!rules.mayBeThisHost && isThisHost(host)) return failed(NOT_THIS_HOST)
  return { host, directory: directory.value }
}

export async function personAndHost(context: AgentToolContext, named: string, rules: { kind?: DirectoryHost['kind']; mayBeThisHost: boolean } = { kind: 'cloud', mayBeThisHost: false }): Promise<{ person: CloudPerson; host: DirectoryHost; directory: DirectoryResponse } | AgentToolResult> {
  const person = await cloudPerson(context)
  if (!person) return failed(SIGN_IN)
  const found = await namedHost(person, named, rules)
  return 'host' in found ? { person, ...found } : found
}

export const hostPath = (hostId: string, action: string) => `/v1/hosts/${encodeURIComponent(hostId)}/${action}`
export const NOT_MADE_BY_SOLUS = 'Solus Cloud does not run this host, so this does not apply to it. list_hosts shows what applies to each host.'

export const packagesField = z.array(z.string().max(128)).max(64).optional()
export const setupScriptField = z.string().max(MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH).optional()
export const hostField = z.string().min(1).max(200).describe('The host: its id, installation id, or exact name from list_hosts.')
export const reasonField = z.string().min(1).max(300).describe('Why, in one sentence; a card shows it.')

export function specProblem(packages: string[] | undefined, catalog: ManagedHostCatalog | undefined, size?: string): string | null {
  if (packages) {
    const problem = cloudMachinePackagesProblem(packages)
    if (problem) return problem
  }
  if (size && catalog && !catalog.sizes.some((offered) => offered.id === size)) return `"${size}" is not a size. Sizes: ${catalog.sizes.map((offered) => offered.id).join(', ')}.`
  return null
}

async function listedSoon(person: CloudPerson, matches: (host: DirectoryHost) => boolean): Promise<DirectoryHost | null> {
  const { timeoutMs, pollMs } = deps?.listing ?? LISTING
  const deadline = Date.now() + timeoutMs
  while (true) {
    const read = await readDirectory(person)
    const listed = read.ok ? read.value.hosts.find(matches) : undefined
    if (listed) return listed
    if (Date.now() >= deadline) return null
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

const NO_CATALOG: ManagedHostCatalog = { sizes: [], defaultSize: null, supportsPackages: true, supportsSetupScript: true }

const createFields = {
  organization: z.string().max(200).optional().describe('An organization id or name. Leave it out when the person did not say: a card asks when they have several.'),
  name: z.string().trim().min(1).max(120).optional().describe('Optional name for the machine. Leave it out unless the person asked for a specific name: Solus picks a generated two-noun name.'),
  size: z.string().max(64).optional().describe('A size id from list_hosts; the default when absent.'),
  packages: packagesField.describe('apt packages to install, e.g. ["docker.io"].'),
  setup_script: setupScriptField.describe('A shell script that runs at the first boot, after the packages.'),
  idle_timeout_minutes: managedHostIdleTimeoutSchema.optional().describe('Minutes of inactivity before the machine sleeps (5-1440, or 0 for never). Defaults to 15.'),
  reason: reasonField,
}

export const createHostAgentTool: AgentTool<typeof createFields> = {
  name: 'create_host',
  description: 'Create a cloud machine that Solus runs for an organization, when the person asks for one (e.g. "make me a cloud machine with Docker"). Give the packages and script they asked for. Waits until it is listed, then returns it; use it with start_sessions.',
  inputFields: createFields,
  requiresApproval: false,
  isOffered: isCloudPersonOffered,
  async execute(input, context) {
    const person = await cloudPerson(context)
    if (!person) return failed(SIGN_IN)
    const directory = await readDirectory(person)
    if (!directory.ok) return failed(directory.text)
    const catalog = directory.value.managedHostCatalog
    const problem = specProblem(input.packages, catalog, input.size)
    if (problem) return failed(problem)
    const organizations = organizationsOf(directory.value)
    if (organizations.length === 0) return failed('You are in no organization. A cloud machine belongs to an organization.')
    const chosen = chosenOrganization(person, organizations, input.organization)
    if ('problem' in chosen) return failed(chosen.problem)
    let choice: CloudMachineChoice = { name: input.name, size: input.size, packages: input.packages, setupScript: input.setup_script, idleTimeoutMinutes: input.idle_timeout_minutes }
    if (chosen.organization) choice.organizationId = chosen.organization.id
    else {
      const draft = Object.fromEntries(Object.entries(choice).filter(([, value]) => value !== undefined))
      const onCard = await choiceOnCard(context, { mode: 'create', reason: input.reason.trim(), organizations, catalog: catalog ?? NO_CATALOG, draft })
      if ('ok' in onCard) return onCard
      choice = onCard
    }
    const request: CreateManagedHostRequest = {
      organizationId: choice.organizationId!,
      label: choice.name ?? generateMachineName({ avoid: directory.value.hosts.map((host) => host.label) }),
    }
    const spec = { size: choice.size, packages: choice.packages, setupScript: choice.setupScript, idleTimeoutMinutes: choice.idleTimeoutMinutes }
    if (Object.values(spec).some((value) => value !== undefined)) request.spec = Object.fromEntries(Object.entries(spec).filter(([, value]) => value !== undefined))
    const created = await cloudRequest(person, '/v1/hosts', createManagedHostResponseSchema, { method: 'POST', body: request })
    if (!created.ok) return failed(created.text)
    const listed = await listedSoon(person, (host) => host.hostId === created.value.hostId)
    if (listed) return answered({ created: true, machine: machineFacts(listed), note: 'Use it with start_sessions.' })
    return answered({ created: true, machine: { id: created.value.hostId }, note: 'Solus Cloud made the machine, but the directory does not list it yet. Call list_hosts in a minute.' })
  },
}

export function specChange(packages: string[] | undefined, setupScript: string | undefined, idleTimeoutMinutes?: number): ManagedHostSpecChangeRequest | null {
  if (packages === undefined && setupScript === undefined && idleTimeoutMinutes === undefined) return null
  const change: ManagedHostSpecChangeRequest = {}
  if (packages !== undefined) change.packages = packages
  if (setupScript !== undefined) change.setupScript = setupScript
  if (idleTimeoutMinutes !== undefined) change.idleTimeoutMinutes = idleTimeoutMinutes
  return change
}

export async function changeOnCard(context: AgentToolContext, person: CloudPerson, host: DirectoryHost, directory: DirectoryResponse, reason: string): Promise<CloudMachineChoice | AgentToolResult> {
  const current = await cloudRequest(person, hostPath(host.hostId, 'spec'), managedHostSpecResponseSchema)
  if (!current.ok) return failed(current.text)
  const size = current.value.size
  const label = size ? directory.managedHostCatalog?.sizes.find((offered) => offered.id === size)?.label ?? size : null
  const currentSpec: Extract<CloudMachineAsk, { mode: 'edit' }>['current'] = {
    packages: current.value.packages,
    setupScript: current.value.setupScript,
  }
  if (current.value.idleTimeoutMinutes !== undefined) currentSpec.idleTimeoutMinutes = current.value.idleTimeoutMinutes
  return choiceOnCard(context, {
    mode: 'edit',
    reason,
    host: { hostId: host.hostId, name: host.label, state: host.managedState ?? null, size: label },
    current: currentSpec,
  })
}

function lifecycleTool(name: string, action: 'start' | 'stop' | 'restart', description: string, schema: typeof managedHostStartResponseSchema): AgentTool<{ host: typeof hostField }> {
  return {
    name,
    description,
    inputFields: { host: hostField },
    requiresApproval: false,
    isOffered: isCloudPersonOffered,
    async execute(input, context) {
      const found = await personAndHost(context, input.host)
      if ('ok' in found) return found
      if (!found.host.hasManagedCompute) return failed(NOT_MADE_BY_SOLUS)
      const result = await cloudRequest(found.person, hostPath(found.host.hostId, action), schema, { method: 'POST' })
      if (!result.ok) return failed(result.text)
      return answered({ machine: { ...machineFacts(found.host), state: result.value.lifecycle } })
    },
  }
}

const startFields = {
  host: hostField,
  idle_timeout_minutes: managedHostIdleTimeoutSchema.optional().describe('Optional minutes of inactivity before the machine sleeps (5-1440, or 0 for never).'),
}

export const startHostAgentTool: AgentTool<typeof startFields> = {
  name: 'start_host',
  description: 'Start a stopped cloud machine that Solus runs. It keeps its disk. It is ready for start_sessions when list_hosts shows "ready".',
  inputFields: startFields,
  requiresApproval: false,
  isOffered: isCloudPersonOffered,
  async execute(input, context) {
    const found = await personAndHost(context, input.host)
    if ('ok' in found) return found
    if (!found.host.hasManagedCompute) return failed(NOT_MADE_BY_SOLUS)
    const body = input.idle_timeout_minutes !== undefined ? { idleTimeoutMinutes: input.idle_timeout_minutes } : undefined
    const result = await cloudRequest(found.person, hostPath(found.host.hostId, 'start'), managedHostStartResponseSchema, { method: 'POST', body })
    if (!result.ok) return failed(result.text)
    return answered({ machine: { ...machineFacts(found.host), state: result.value.lifecycle } })
  },
}
export const stopHostAgentTool = lifecycleTool('stop_host', 'stop', 'Stop a cloud machine that Solus runs, to save cost. It keeps its disk; start_host brings it back. Never this host.', managedHostStopResponseSchema)
export const restartHostAgentTool = lifecycleTool('restart_host', 'restart', 'Restart a running cloud machine that Solus runs, e.g. when it does not answer. Its disk stays. Never this host.', managedHostRestartResponseSchema)

export const deleteHostAgentTool: AgentTool<{ host: typeof hostField }> = {
  name: 'delete_host',
  description: 'Delete a cloud machine from its organization. A machine that Solus runs is destroyed with its disk; this cannot be undone. Only when the person asks. Organization owners only. Never this host. To forget a personal host here, use remove_host.',
  inputFields: { host: hostField },
  requiresApproval: true,
  isOffered: isCloudPersonOffered,
  async execute(input, context) {
    const found = await personAndHost(context, input.host)
    if ('ok' in found) return found
    const result = await cloudRequest(found.person, hostPath(found.host.hostId, 'machine'), z.null(), { method: 'DELETE' })
    if (!result.ok) return failed(result.text)
    return answered({ deleted: true, machine: { id: found.host.hostId, name: found.host.label } })
  },
}

export const JOIN_COMMAND = 'PATH="$HOME/.local/bin:$PATH" SOLUS_LINK_CODE="$(cat)" solus setup'
const JOIN_TIMEOUT_MS = 5 * 60_000
const MAX_OUTPUT = 4_000

export interface JoinInput {
  organization?: string
  address: string
  ssh_target: string
  identity_file?: string
  reason: string
}

function httpsOrigin(address: string): string | null {
  try {
    const url = new URL(address.trim())
    return url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.username ? url.origin : null
  } catch { return null }
}

async function joinTarget(input: Pick<JoinInput, 'address' | 'ssh_target' | 'identity_file'>, ssh: CloudMachineToolsDeps['ssh']): Promise<{ address: string; target: SshTarget } | AgentToolResult> {
  const address = httpsOrigin(input.address)
  if (!address) return failed('address must be an https:// origin with no path, for example https://build.example.com.')
  const resolved = resolveSshTarget(undefined, input.ssh_target)
  if (resolved.status !== 'ready') return failed('Give the SSH target, for example ubuntu@3.91.20.4.')
  const target = resolved.target
  const identityFile = input.identity_file?.trim()
  if (identityFile) {
    const key = checkIdentityFile(identityFile, 'this host')
    if (key.status !== 'ok') return failed(key.message)
    target.identityFile = identityFile
  }
  if (await ssh.resolvesToThisMachine(target)) return failed('That SSH target is this computer. Join another machine.')
  return { address, target }
}

export const joinMachine = {
  async execute(input: JoinInput, context: AgentToolContext): Promise<AgentToolResult> {
    const principal = workspaceToolAuthority()
    if (!principal || !isHostOwner(principal) || principal.via !== 'local' || !deps) return failed('Only the owner of this host, at this host, can join a machine over SSH.')
    const person = await cloudPerson(context)
    if (!person) return failed(SIGN_IN)
    const machine = await joinTarget(input, deps.ssh)
    if ('ok' in machine) return machine
    const { address, target } = machine
    const directory = await readDirectory(person)
    if (!directory.ok) return failed(directory.text)
    const organizations = organizationsOf(directory.value)
    const chosen = chosenOrganization(person, organizations, input.organization)
    if ('problem' in chosen) return failed(chosen.problem)
    let organizationId = chosen.organization?.id
    if (!organizationId) {
      const onCard = await choiceOnCard(context, { mode: 'join', reason: input.reason.trim(), organizations, address })
      if ('ok' in onCard) return onCard
      organizationId = onCard.organizationId
    }
    const origin = deps.accountOrigin()
    if (!origin || !organizationId) return failed('This host is not linked to Solus Cloud.')
    const ticket = await cloudRequest(person, '/v1/enrollment-tickets', enrollmentTicketResponseSchema, { method: 'POST', body: { organizationId } })
    if (!ticket.ok) return failed(ticket.text)
    const code = formatLinkCode(ticket.value.ticket, origin)
    const known = new Set(directory.value.hosts.map((host) => host.hostId))
    const run = await deps.ssh.run(target, code, ['--address', address], { command: JOIN_COMMAND, acceptNewHostKey: true, timeoutMs: JOIN_TIMEOUT_MS })
    const output = `${run.stdout}\n${run.stderr}`.replaceAll(code, '[link code]').replaceAll(ticket.value.ticket, '[link code]').trim().slice(-MAX_OUTPUT)
    if (run.code !== 0) {
      const hint = isSshAuthFailure(output) ? ' SSH refused the keys of this host: use add_host, or give identity_file.' : ''
      return failed(`The join failed on ${input.ssh_target} (exit ${run.code}).${hint} The code was not used, and it ends in ten minutes. Output:\n${output}`)
    }
    const listed = await listedSoon(person, (host) => !known.has(host.hostId) && host.kind === 'cloud' && host.organizationIds.includes(organizationId))
    return answered({
      joined: true,
      machine: listed ? machineFacts(listed) : null,
      output,
      note: listed ? 'Use it with start_sessions.' : 'The command finished, but the directory does not list the machine yet. Call list_hosts in a minute.',
    })
  },
}
