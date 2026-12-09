import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import { z } from 'zod'
import type { HostOperatingSystem } from '@solus/contracts/types'
import {
  enrollHostResponseSchema,
  hostLinkResponseSchema,
  hostRegistrationSchema,
  isOrganizationTicket,
  parseLinkCode,
  tokenEndpoint,
  uplinkErrorBodySchema,
  type EnrollHostRequest,
  type HostLinkResponse,
  type HostOwnerIdentity,
  type HostRegistration,
  type HostRegistrationRequest,
  type HostRegistrationStatus,
  type LinkHostResponse,
} from '@solus/contracts/uplink'
import type { FetchLike } from '../admission/access-tokens'
import { getHostId } from '../admission/auth'
import { createLogger } from '../logger'
import { solusDir } from '../platform/paths'
import { persistEnrolledLink } from '../transport/uplink/link'
import type { BootLinkCode } from './boot-link-code'
import type { CloudMachineFacts } from './machine-kind'
import {
  HostCredentialError,
  forgetHostKey,
  clientCredential,
  generateHostKey,
  loadHostKey,
  publicJwkOf,
  saveHostKey,
  type HostCredential,
  type PrivateJwk,
} from './host-credential'

const log = createLogger('main', 'host-registration')


const REGISTRATION_FILE = 'host-registration.json'
const CLOUD_MACHINE_FILE = 'cloud-machine.json'
const BOOT_ENROLL_RETRY_FIRST_MS = 5_000
const BOOT_ENROLL_RETRY_MAX_MS = 60_000
const UNREADABLE_CLOUD_ORGANIZATION = 'unreadable-cloud-machine-record'
const REQUEST_TIMEOUT_MS = 10_000
const RESUME_RETRY_FIRST_MS = 30_000
const RESUME_RETRY_MAX_MS = 10 * 60_000

const persistedRegistrationSchema = z.object({
  version: z.literal(1),
  registration: hostRegistrationSchema,
}).strict()
type PersistedRegistration = z.infer<typeof persistedRegistrationSchema>

const cloudMachineSchema = z.object({
  version: z.literal(1),
  organizationId: z.string().min(1),
  hasManagedCompute: z.boolean().optional(),
}).strict()

interface MachineFacts {
  hostId: string
  label: string
  os: HostOperatingSystem | undefined
}

interface Enrollment {
  registration: HostRegistration
  key: { clientId: string; privateJwk: PrivateJwk }
  link?: LinkHostResponse
}

export interface HostRegistrarDeps {
  hostLabel: () => string
  os: () => HostOperatingSystem | undefined
  owner: () => HostOwnerIdentity | null
  onRegistrationChanged?: (registration: HostRegistration | null) => void
  onStatusChanged?: () => void
  holdsWork?: () => Promise<boolean>
  isDesktopApp?: () => boolean
  fetchImpl?: FetchLike
  schedule?: (run: () => Promise<void>, delayMs: number) => () => void
}

interface ResumeAttempt {
  remote: HostLinkResponse | null
  isUnanswered: boolean
}

function scheduleTimer(run: () => Promise<void>, delayMs: number): () => void {
  const timer = setTimeout(() => { void run() }, delayMs)
  timer.unref?.()
  return () => clearTimeout(timer)
}

export class HostRegistrationError extends Error {
  constructor(readonly code: 'not-registered' | 'register-rejected' | 'control-plane-unreachable', message: string) {
    super(message)
    this.name = 'HostRegistrationError'
  }
}


export class HostRegistrar {
  private persisted: PersistedRegistration | null
  private heldCredential: { key: string; credential: HostCredential } | null = null
  private registering: Promise<HostRegistrationStatus> | null = null
  private cancelResumeRetry: (() => void) | null = null
  private isResumeStopped = false

  constructor(private readonly deps: HostRegistrarDeps) {
    this.persisted = readPersistedRegistration()
  }

  current(): HostRegistration | null {
    return this.persisted?.registration ?? null
  }

  needsRegistration(): boolean {
    return !this.credential()
  }

  credential(): HostCredential | null {
    const registration = this.current()
    const key = registration ? loadHostKey() : null
    if (!registration || !key || key.generation !== registration.generation) return null
    const cacheKey = `${key.clientId}\u0000${key.generation}\u0000${key.privateJwk.x}`
    if (this.heldCredential?.key !== cacheKey) {
      const options: Parameters<typeof clientCredential>[0] = { clientId: key.clientId, privateJwk: key.privateJwk, tokenEndpoint: tokenEndpoint(registration.directoryUrl) }
      if (this.deps.fetchImpl) options.fetchImpl = this.deps.fetchImpl
      this.heldCredential = { key: cacheKey, credential: clientCredential(options) }
    }
    return this.heldCredential.credential
  }

  async controlToken(): Promise<string> {
    const credential = this.credential()
    if (!credential) throw new HostRegistrationError('not-registered', 'This host is not registered to a Solus account.')
    try {
      return await credential.hostAccessToken()
    } catch (error) {
      if (error instanceof HostCredentialError && error.code === 'refused') {
        this.forget()
        throw new HostRegistrationError('not-registered', 'Solus cloud no longer accepts this host’s registration.')
      }
      throw new HostRegistrationError('control-plane-unreachable', error instanceof Error ? error.message : String(error))
    }
  }

  status(): HostRegistrationStatus {
    if (!this.persisted) return { registered: false }
    return { registered: true, registration: this.persisted.registration, owner: this.deps.owner() }
  }

  register(request: HostRegistrationRequest): Promise<HostRegistrationStatus> {
    const run = (this.registering ?? Promise.resolve(this.status()))
      .catch(() => this.status())
      .then(() => this.registerNow(request))
    this.registering = run
    return run.finally(() => { if (this.registering === run) this.registering = null })
  }

  private async registerNow(request: HostRegistrationRequest): Promise<HostRegistrationStatus> {
    const isRegistered = this.persisted !== null && this.credential() !== null
    assertTicketFitsDataDirectory(request.ticket)
    if (isOrganizationTicket(request.ticket)) {
      if (this.deps.isDesktopApp?.()) throw new HostRegistrationError('register-rejected', 'The server of the desktop app is a personal computer always. An organization code makes a standalone Solus server a cloud host.')
      if (isRegistered) throw new HostRegistrationError('register-rejected', 'This server is registered already. A cloud machine starts with new data: use a new data directory.')
      if (!readStoredCloudMachine() && await this.deps.holdsWork?.()) throw new HostRegistrationError('register-rejected', 'This server holds sessions already. A cloud machine starts with new data: use a new data directory.')
    } else if (isRegistered) {
      return this.status()
    }
    const facts: MachineFacts = { hostId: getHostId(), label: this.deps.hostLabel(), os: this.deps.os() }
    const enrollment = await enroll(request, facts, (await generateHostKey()).privateJwk, this.deps.fetchImpl)
    storeEnrollment(enrollment)
    this.setPersisted({ version: 1, registration: enrollment.registration })
    log.info('host_registered', { hostId: enrollment.registration.hostId, generation: enrollment.registration.generation })
    return this.status()
  }

  async resume(): Promise<HostLinkResponse | null> {
    return (await this.attemptResume()).remote
  }

  async resumeUntilAnswered(follow: (remote: HostLinkResponse | null, isRetrying: boolean) => Promise<void>): Promise<void> {
    const attempt = await this.attemptResume()
    const isRetrying = attempt.isUnanswered && !this.isResumeStopped
    if (isRetrying) this.scheduleResumeRetry(follow, RESUME_RETRY_FIRST_MS)
    await follow(attempt.remote, isRetrying)
  }

  stopResuming(): void {
    this.isResumeStopped = true
    this.cancelResumeRetry?.()
    this.cancelResumeRetry = null
  }

  private scheduleResumeRetry(follow: (remote: HostLinkResponse | null, isRetrying: boolean) => Promise<void>, delayMs: number): void {
    log.info('host_registration_resume_retry_scheduled', { hostId: this.current()?.hostId ?? null, delayMs })
    const schedule = this.deps.schedule ?? scheduleTimer
    this.cancelResumeRetry = schedule(() => {
      this.cancelResumeRetry = null
      return this.retryResume(follow, delayMs)
    }, delayMs)
  }

  private async retryResume(follow: (remote: HostLinkResponse | null, isRetrying: boolean) => Promise<void>, lastDelayMs: number): Promise<void> {
    const attempt = await this.attemptResume()
    if (this.isResumeStopped) return
    if (attempt.isUnanswered) {
      this.scheduleResumeRetry(follow, Math.min(lastDelayMs * 2, RESUME_RETRY_MAX_MS))
      return
    }
    log.info('host_registration_resume_answered', { hostId: this.current()?.hostId ?? null, registered: this.current() !== null })
    try {
      await follow(attempt.remote, false)
    } catch (error) {
      log.warn('host_registration_resume_follow_failed', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async attemptResume(): Promise<ResumeAttempt> {
    try {
      const remote = await this.check()
      return { remote, isUnanswered: remote === null && this.credential() !== null }
    } catch (error) {
      log.warn('host_registration_resume_failed', { error: error instanceof Error ? error.message : String(error) })
      return { remote: null, isUnanswered: error instanceof HostRegistrationError && error.code === 'control-plane-unreachable' }
    }
  }

  async check(): Promise<HostLinkResponse | null> {
    const registration = this.current()
    if (!registration || !this.credential()) return null
    let token: string
    try {
      token = await this.controlToken()
    } catch (error) {
      log.warn('host_registration_check_failed', { error: error instanceof Error ? error.message : String(error) })
      return null
    }
    const response = await this.request(`${registration.directoryUrl}/v1/hosts/${registration.hostId}/link`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    }).catch(() => null)
    if (!response) return null
    if (response.status === 401 || response.status === 404) {
      this.forget()
      return null
    }
    if (!response.ok) return null
    const record = hostLinkResponseSchema.parse(await response.json())
    if (record.generation > registration.generation) {
      this.forget()
      return null
    }
    return record
  }

  private forget(): void {
    if (!this.persisted) return
    log.warn('host_registration_refused', { hostId: this.persisted.registration.hostId })
    forgetHostKey()
    this.heldCredential = null
    this.setPersisted(null)
  }

  private request(url: string, init: RequestInit): Promise<Response> {
    return (this.deps.fetchImpl ?? fetch)(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).catch((err) => {
      throw new HostRegistrationError('control-plane-unreachable', `Solus cloud is not reachable: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  private setPersisted(next: PersistedRegistration | null): void {
    const changed = this.persisted?.registration.hostId !== next?.registration.hostId || this.persisted?.registration.generation !== next?.registration.generation
    this.persisted = next
    writePersistedRegistration(next)
    if (changed) this.deps.onRegistrationChanged?.(this.current())
    this.deps.onStatusChanged?.()
  }
}

async function enroll(request: HostRegistrationRequest, machine: MachineFacts, privateJwk: PrivateJwk, fetchImpl: FetchLike = fetch, proxiedPort?: number): Promise<Enrollment> {
  const body: EnrollHostRequest = {
    ticket: request.ticket,
    hostId: machine.hostId,
    label: machine.label,
    os: machine.os,
    publicJwk: publicJwkOf(privateJwk),
  }
  if (request.address && isOrganizationTicket(request.ticket)) body.address = request.address
  if (proxiedPort !== undefined && isOrganizationTicket(request.ticket)) body.proxiedPort = proxiedPort
  const response = await fetchImpl(`${normalizeOrigin(request.directoryUrl)}/v1/hosts/enroll`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((err) => {
    throw new HostRegistrationError('control-plane-unreachable', `Solus cloud is not reachable: ${err instanceof Error ? err.message : String(err)}`)
  })
  if (response.status >= 500) throw new HostRegistrationError('control-plane-unreachable', `Solus cloud could not register this host (${response.status}).`)
  if (!response.ok) {
    const detail = uplinkErrorBodySchema.safeParse(await response.json().catch(() => ({})))
    throw new HostRegistrationError('register-rejected', registerRejectionMessage(response.status, detail.data?.error))
  }
  const enrolled = enrollHostResponseSchema.parse(await response.json())
  const result: Enrollment = {
    registration: enrolled.registration,
    key: { clientId: enrolled.oauthClient.clientId, privateJwk },
  }
  if (enrolled.link) result.link = enrolled.link
  return result
}

function storeEnrollment(enrollment: Enrollment): void {
  const { registration } = enrollment
  for (const url of [registration.issuer, registration.jwksUrl, registration.directoryUrl, ...(registration.apiUrl ? [registration.apiUrl] : [])]) {
    if (!isSecureOrigin(url)) throw new HostRegistrationError('register-rejected', `Solus cloud named an insecure address (${url}); the host was not registered.`)
  }
  const remembered = readStoredCloudMachine()
  if (remembered && remembered.organizationId !== registration.organizationId) {
    throw new HostRegistrationError('register-rejected', 'This data directory belongs to a cloud machine of another organization. Use a new data directory.')
  }
  saveHostKey({ clientId: enrollment.key.clientId, generation: registration.generation, privateJwk: enrollment.key.privateJwk })
  if (registration.organizationId) writeCloudMachine({ organizationId: registration.organizationId, hasManagedCompute: registration.hasManagedCompute })
}

function assertTicketFitsDataDirectory(ticket: string): void {
  if (readStoredCloudMachine() && !isOrganizationTicket(ticket)) {
    throw new HostRegistrationError('register-rejected', 'This data directory belongs to a cloud machine. Use a new data directory.')
  }
}

export async function enrollAtBoot(input: { code: BootLinkCode; machine: MachineFacts; proxiedPort?: number; holdsWork?: () => Promise<boolean>; fetchImpl?: FetchLike; wait?: (delayMs: number) => Promise<void> }): Promise<HostRegistration | null> {
  const stored = readPersistedRegistration()?.registration
  if (stored && loadHostKey()?.generation === stored.generation) return null
  if (!input.code.code.includes('@')) throw new HostRegistrationError('register-rejected', 'The link code in the environment does not name its Solus cloud.')
  const request: HostRegistrationRequest = parseLinkCode(input.code.code, 'https://invalid.invalid')
  if (!isOrganizationTicket(request.ticket)) throw new HostRegistrationError('register-rejected', 'An organization enrollment code is required at boot.')
  if (input.code.address) request.address = input.code.address
  assertTicketFitsDataDirectory(request.ticket)
  if (!readStoredCloudMachine() && await input.holdsWork?.()) {
    throw new HostRegistrationError('register-rejected', 'This server holds sessions already. A cloud machine starts with new data: use a new data directory.')
  }
  const wait = input.wait ?? ((delayMs: number) => new Promise<void>((resolve) => { setTimeout(resolve, delayMs) }))
  const { privateJwk } = await generateHostKey()
  for (let delayMs = BOOT_ENROLL_RETRY_FIRST_MS; ; delayMs = Math.min(delayMs * 2, BOOT_ENROLL_RETRY_MAX_MS)) {
    try {
      const enrollment = await enroll(request, input.machine, privateJwk, input.fetchImpl, input.proxiedPort)
      storeEnrollment(enrollment)
      writePersistedRegistration({ version: 1, registration: enrollment.registration })
      if (enrollment.link) persistEnrolledLink(enrollment.registration.hostId, enrollment.link)
      log.info('host_enrolled_at_boot', { hostId: enrollment.registration.hostId, generation: enrollment.registration.generation, organizationId: enrollment.registration.organizationId ?? null })
      return enrollment.registration
    } catch (error) {
      if (!(error instanceof HostRegistrationError) || error.code !== 'control-plane-unreachable') throw error
      log.warn('host_boot_enrollment_retry_scheduled', { delayMs, error: error.message })
      await wait(delayMs)
    }
  }
}

function registerRejectionMessage(status: number, code: string | undefined): string {
  switch (code) {
    case 'invalid_ticket': return 'The registration ticket is invalid or has expired. Try again.'
    case 'not_a_member': return 'The account that made the code is no longer a member of that organization.'
    case 'refused_by_host_policy': return 'That organization does not allow cloud machines.'
    case 'machine_address_invalid': return 'The address of this machine is not valid. Give an `https://` address with no path, for example `--address https://machine.example.com`.'
    case 'tunnel_not_configured': return 'This Solus cloud has no tunnels. Give the HTTPS address of this machine with `--address`.'
    default: return `Solus cloud refused to register this host (${status}).`
  }
}

function normalizeOrigin(directoryUrl: string): string {
  return new URL(directoryUrl).origin
}

export function isSecureOrigin(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:') return true
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
  } catch {
    return false
  }
}

function registrationFile(): string {
  return join(solusDir(), REGISTRATION_FILE)
}

export function readStoredRegistration(): HostRegistration | null {
  return readPersistedRegistration()?.registration ?? null
}

export function readStoredCloudMachine(): CloudMachineFacts | null {
  const file = join(solusDir(), CLOUD_MACHINE_FILE)
  if (!existsSync(file)) return null
  try {
    const parsed = cloudMachineSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    if (parsed.success) return { organizationId: parsed.data.organizationId, hasManagedCompute: parsed.data.hasManagedCompute }
    log.warn('cloud_machine_file_unreadable', { issues: parsed.error.issues.map((issue) => issue.path.join('.')) })
  } catch (err) {
    log.warn('cloud_machine_file_unreadable', { error: err instanceof Error ? err.message : String(err) })
  }
  return { organizationId: UNREADABLE_CLOUD_ORGANIZATION }
}

function writeCloudMachine(facts: { organizationId: string; hasManagedCompute: boolean | undefined }): void {
  const dir = solusDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const record: z.infer<typeof cloudMachineSchema> = { version: 1, organizationId: facts.organizationId }
  if (facts.hasManagedCompute) record.hasManagedCompute = true
  writeFileSync(join(dir, CLOUD_MACHINE_FILE), JSON.stringify(record, null, 2), { mode: 0o600 })
}

function readPersistedRegistration(): PersistedRegistration | null {
  const file = registrationFile()
  if (!existsSync(file)) return null
  try {
    const parsed = persistedRegistrationSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    if (!parsed.success) return null
    const hostId = getHostId()
    if (parsed.data.registration.hostId === hostId) return parsed.data
    log.warn('host_registration_discarded', { registeredHostId: parsed.data.registration.hostId, hostId })
    writePersistedRegistration(null)
    return null
  } catch (err) {
    log.warn('host_registration_file_unreadable', { error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

function writePersistedRegistration(value: PersistedRegistration | null): void {
  const file = registrationFile()
  if (!value) {
    if (existsSync(file)) unlinkSync(file)
    return
  }
  const dir = solusDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 })
}
