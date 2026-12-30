import { addMachineOutcomeAnswers, PAIR_APPROVAL_TTL_MS, type AddMachineAsk, type AddMachineWay } from '@solus/contracts/add-machine'
import type { HostListing } from '@solus/contracts/host-list'
import type { HostPairRequest } from '@solus/contracts/host-pairing'
import type { SshAddProgress, SshAddRequest, SshAddResult } from '@solus/contracts/remote-machines'
import { otherMachineWay, sshUnreachableReason, sshUserOf, withSshUser, type AddMachineCandidate } from '@solus/client-core/add-machine-candidates'
import { addMachineStatusCard, type SettingsCopyStep } from '@solus/client-core/add-machine-progress'
import type { StatusCardState } from '@solus/contracts/types'
import {
  attemptField,
  candidateAttempt,
  nextIndex,
  OTHER_MACHINE_KEY,
  otherMachineAttempt,
  outcomeWay,
  pairRequest,
  sshCardOutcome,
  targetName,
  type AttemptBuild,
  type CardAttempt,
  type CardField,
} from './add-machine-card'
import { newCheckCode } from '../../../lib/check-code'

export interface AddMachineCardDeps {
  candidates: () => readonly AddMachineCandidate[]
  ask?: () => AddMachineAsk
  addOverSsh: (request: SshAddRequest) => Promise<SshAddResult>
  pair: (request: HostPairRequest) => Promise<HostListing>
  watchSshProgress: (requestId: string, onProgress: (progress: SshAddProgress) => void) => () => void
  mint: (serverId: string) => Promise<string>
  answer: (answers: Record<string, string>) => Promise<boolean>
  passwordIssue: () => string
  sessionHostUser: () => string
  afterSshAdd: (result: SshAddResult) => Promise<void>
  deviceLabel: () => string
  /** The name of the host whose settings this new one gets, or null for none. */
  settingsFrom: (hostId: string) => string | null
  copySettings: (hostId: string) => Promise<void>
  noticeAdded: (label: string, hostId: string, hasCopiedSettings: boolean) => void
}

export type AddMachineCardPhase = 'choose' | 'sending' | 'added' | 'closed'

type Added = { hostId: string; label: string; attempt: CardAttempt }

export interface KeyPermissionsIssue {
  identityFile: string
  message: string
}

interface SentAttempt {
  id: string
  way: AddMachineWay
  name: string
  sshTarget?: string
}

export class AddMachineCardState {
  otherMachine = $state('')
  identityFile = $state('')
  isSshDetailsOpen = $state(false)
  sshUser = $state('')
  keyPermissions = $state<KeyPermissionsIssue | null>(null)
  #isFixingKey = false
  code = $state('')
  password = $state('')
  useCode = $state(false)
  useApproval = $state(false)
  isPasswordAsked = $state(false)
  phase = $state<AddMachineCardPhase>('choose')
  failure = $state<{ field: CardField; message: string } | null>(null)
  approval = $state<{ checkCode: string; expiresAt: number } | null>(null)
  sshSteps = $state<SshAddProgress[]>([])
  addedLabel = $state('')
  settingsCopy = $state<SettingsCopyStep | null>(null)
  #pickedKey = $state<string | null>(null)
  #sent = $state<SentAttempt | null>(null)

  constructor(private readonly deps: AddMachineCardDeps) {
    const ask = deps.ask?.()
    this.otherMachine = ask?.sshTarget?.trim() ?? ''
    this.identityFile = ask?.identityFile?.trim() ?? ''
  }

  get rowKeys(): string[] {
    return [...this.deps.candidates().map((candidate) => candidate.key), OTHER_MACHINE_KEY]
  }

  get selectedKey(): string {
    const keys = this.rowKeys
    if (this.#pickedKey && keys.includes(this.#pickedKey)) return this.#pickedKey
    const askedTarget = this.deps.ask?.().sshTarget?.trim()
    if (askedTarget) {
      return this.deps.candidates().find((candidate) => candidate.sshTarget === askedTarget)?.key ?? OTHER_MACHINE_KEY
    }
    return keys[0]
  }

  get isOtherRow(): boolean {
    return this.selectedKey === OTHER_MACHINE_KEY
  }

  get isSshTargetRow(): boolean {
    return this.isOtherRow && otherMachineWay(this.otherMachine) === 'ssh'
  }

  get isAddressRow(): boolean {
    return this.isOtherRow && otherMachineWay(this.otherMachine) === 'address'
  }

  get selectedSshTarget(): string {
    if (this.isSshTargetRow) return this.otherMachine.trim()
    return this.selected?.sshTarget ?? ''
  }

  get isSshChoice(): boolean {
    if (this.useCode || this.useApproval) return false
    if (this.isSshDetailsOpen) return true
    return this.isOtherRow ? this.isSshTargetRow && !!this.otherMachine.trim() : this.selected?.way === 'ssh'
  }

  get sshDestination(): string {
    return withSshUser(this.selectedSshTarget, '')
  }

  get canUseCode(): boolean {
    return this.isSshChoice && !!this.selected?.url
  }

  get canUseSsh(): boolean {
    return this.useCode && !this.isSshDetailsOpen && !this.useApproval && !this.selected?.minted && !!this.selected?.sshTarget
  }

  get machineName(): string {
    if (this.isSshTargetRow) return this.otherMachine.trim() || 'the other machine'
    return targetName(this.selected, this.otherMachine)
  }

  get selected(): AddMachineCandidate | null {
    return this.deps.candidates().find((candidate) => candidate.key === this.selectedKey) ?? null
  }

  get statusCard(): StatusCardState | null {
    const sent = this.#sent
    if (!sent) return null
    const standing = this.phase === 'sending' ? 'running' : this.phase === 'added' ? 'done' : null
    if (!standing) return null
    return addMachineStatusCard({
      attemptId: sent.id,
      way: sent.way,
      name: sent.name,
      sshTarget: sent.sshTarget,
      sshSteps: this.sshSteps,
      standing,
      error: this.failure?.message ?? '',
      settingsCopy: this.settingsCopy,
    })
  }


  get showsCodeField(): boolean {
    if (this.useApproval) return false
    return this.useCode || this.isAddressRow
  }

  get canAskApproval(): boolean {
    return !this.useApproval && (this.isAddressRow || (!!this.selected?.url && !this.selected.minted))
  }

  select(key: string): void {
    if (this.phase !== 'choose' || this.isSshDetailsOpen || key === this.selectedKey) return
    this.#pickedKey = key
    this.useCode = false
    this.useApproval = false
    this.isPasswordAsked = false
    this.keyPermissions = null
    this.failure = null
    this.code = ''
    this.password = ''
  }

  move(key: 'ArrowUp' | 'ArrowDown'): void {
    const keys = this.rowKeys
    this.select(keys[nextIndex(keys.indexOf(this.selectedKey), keys.length, key)])
  }

  openSshDetails(): void {
    this.sshUser = sshUserOf(this.selectedSshTarget) || this.deps.sessionHostUser()
    this.isSshDetailsOpen = true
    this.failure = null
  }

  closeSshDetails(): void {
    this.isSshDetailsOpen = false
    this.isPasswordAsked = false
    this.keyPermissions = null
    this.failure = null
    this.password = ''
    this.#sent = null
  }

  enterCode(): void {
    if (this.isSshDetailsOpen) this.closeSshDetails()
    this.useCode = true
    this.useApproval = false
    this.failure = null
  }

  useSsh(): void {
    this.useCode = false
    this.failure = null
    this.code = ''
    this.openSshDetails()
  }

  askApproval(): void {
    this.useApproval = true
    this.useCode = false
    this.failure = null
  }

  async add(): Promise<void> {
    if (this.phase !== 'choose') return
    if (this.isSshChoice && !this.isSshDetailsOpen) {
      this.openSshDetails()
      return
    }
    const selected = this.selected
    const build = this.#buildAttempt()
    this.keyPermissions = null
    if ('error' in build) {
      this.#sent = null
      this.failure = { field: build.field, message: build.error }
      return
    }
    const hasPassword = build.attempt.way === 'ssh' && !!this.password
    const issue = hasPassword ? this.deps.passwordIssue() : ''
    if (issue) {
      this.#sent = null
      this.password = ''
      this.failure = { field: 'password', message: issue }
      return
    }
    this.#sent = {
      id: crypto.randomUUID(),
      way: outcomeWay(build.attempt),
      name: this.machineName,
      sshTarget: build.attempt.way === 'ssh' ? build.attempt.sshTarget : undefined,
    }
    this.sshSteps = []
    this.phase = 'sending'
    this.failure = null
    try {
      const added = await this.#run(build.attempt)
      if (!added) return
      this.addedLabel = added.label
      await this.#copySettings(added.hostId)
      this.phase = 'added'
      this.deps.noticeAdded(added.label, added.hostId, this.settingsCopy?.standing === 'done')
      await this.deps.answer(addMachineOutcomeAnswers({ status: 'added', hostId: added.hostId, way: outcomeWay(added.attempt) }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const unreachable = build.attempt.way === 'ssh' && selected?.url ? sshUnreachableReason(message) : null
      if (unreachable) {
        this.#sent = null
        this.isSshDetailsOpen = false
        this.useCode = true
        this.failure = { field: 'general', message: `SSH could not reach ${this.sshDestination}: ${unreachable}.` }
        return
      }
      const field = attemptField(build.attempt, this.isAddressRow, hasPassword, message)
      if (field === 'identity') this.#sent = null
      this.failure = { field, message }
    } finally {
      this.code = ''
      this.password = ''
      this.approval = null
      if (this.phase === 'sending') this.phase = 'choose'
    }
  }

  async #copySettings(hostId: string): Promise<void> {
    const from = this.deps.settingsFrom(hostId)
    if (!from) return
    this.settingsCopy = { from, standing: 'running' }
    try {
      await this.deps.copySettings(hostId)
      this.settingsCopy = { from, standing: 'done' }
    } catch (error) {
      this.settingsCopy = { from, standing: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
  }

  #buildAttempt(): AttemptBuild {
    const selected = this.selected
    const isSsh = this.isSshChoice
    const identityFile = isSsh ? this.identityFile : ''
    if (!selected) {
      return otherMachineAttempt(isSsh ? withSshUser(this.otherMachine, this.sshUser) : this.otherMachine, this.code, this.useCode, identityFile, this.useApproval)
    }
    const row = isSsh && selected.sshTarget ? { ...selected, way: 'ssh' as const, sshTarget: withSshUser(selected.sshTarget, this.sshUser) } : selected
    return candidateAttempt(row, this.code, this.useCode, identityFile, this.useApproval)
  }

  async fixKeyPermissions(): Promise<void> {
    if (!this.keyPermissions || this.phase !== 'choose') return
    this.keyPermissions = null
    this.#isFixingKey = true
    await this.add()
    this.#isFixingKey = false
  }

  async decline(): Promise<void> {
    if (this.phase !== 'choose') return
    this.code = ''
    this.password = ''
    this.phase = 'sending'
    const answered = await this.deps.answer(addMachineOutcomeAnswers({ status: 'declined' })).catch(() => false)
    this.phase = answered ? 'closed' : 'choose'
  }

  async #run(attempt: CardAttempt): Promise<Added | null> {
    switch (attempt.way) {
      case 'ssh':
        return this.#addOverSsh(attempt)
      case 'minted': {
        let code: string
        try {
          code = await this.deps.mint(attempt.serverId)
        } catch {
          return this.#joinWithoutCode({ way: 'network', url: attempt.url })
        }
        const listing = await this.deps.pair({ url: attempt.url, code })
        return { hostId: listing.hostId, label: listing.label, attempt }
      }
      case 'network':
        return this.#joinWithoutCode(attempt)
      default:
        return this.#pair(attempt)
    }
  }

  async #joinWithoutCode(attempt: Extract<CardAttempt, { way: 'network' }>): Promise<Added | null> {
    try {
      return await this.#pair(attempt)
    } catch (error) {
      const selected = this.selected
      if (!this.useCode && !selected?.minted && selected?.sshTarget) return this.#sshAfterJoin(selected.sshTarget)
      this.useCode = true
      throw error
    }
  }

  async #sshAfterJoin(rowTarget: string): Promise<Added | null> {
    const sshTarget = withSshUser(rowTarget, sshUserOf(rowTarget) || this.deps.sessionHostUser())
    if (this.#sent) {
      this.#sent.way = 'ssh'
      this.#sent.sshTarget = sshTarget
    }
    try {
      const added = await this.#addOverSsh({ way: 'ssh', sshTarget })
      if (!added) this.#showSshDetails(sshTarget)
      return added
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const unreachable = sshUnreachableReason(message)
      this.#sent = null
      if (unreachable) {
        this.useCode = true
        this.failure = { field: 'general', message: `SSH could not reach ${withSshUser(rowTarget, '')}: ${unreachable}.` }
      } else {
        this.#showSshDetails(sshTarget)
        this.failure = { field: 'general', message }
      }
      return null
    }
  }

  #showSshDetails(sshTarget: string): void {
    this.sshUser = sshUserOf(sshTarget)
    this.isSshDetailsOpen = true
  }

  async #pair(attempt: Extract<CardAttempt, { way: 'approve' | 'code' | 'network' }>): Promise<Added> {
    const checkCode = attempt.way === 'approve' ? newCheckCode() : ''
    if (this.#sent) this.#sent.way = outcomeWay(attempt)
    if (checkCode) this.approval = { checkCode, expiresAt: Date.now() + PAIR_APPROVAL_TTL_MS }
    const listing = await this.deps.pair(pairRequest(attempt, checkCode))
    return { hostId: listing.hostId, label: listing.label, attempt }
  }

  async #addOverSsh(attempt: Extract<CardAttempt, { way: 'ssh' }>): Promise<Added | null> {
    const requestId = crypto.randomUUID()
    const stop = this.deps.watchSshProgress(requestId, (progress) => { this.sshSteps.push(progress) })
    try {
      const request: SshAddRequest = { sshTarget: attempt.sshTarget, deviceLabel: this.deps.deviceLabel(), requestId }
      if (attempt.identityFile) request.identityFile = attempt.identityFile
      if (attempt.identityFile && this.#isFixingKey) request.fixIdentityFilePermissions = true
      this.#isFixingKey = false
      if (this.password) request.authSecret = this.password
      this.password = ''
      const result = await this.deps.addOverSsh(request)
      const outcome = sshCardOutcome(result)
      if (outcome.kind === 'ask-password') {
        this.isPasswordAsked = true
        this.failure = { field: 'password', message: outcome.message }
        return null
      }
      if (outcome.kind === 'key-permissions') {
        this.#sent = null
        this.keyPermissions = { identityFile: outcome.identityFile, message: outcome.message }
        return null
      }
      if (outcome.kind === 'failed') throw new Error(outcome.message)
      await this.deps.afterSshAdd(result)
      return { hostId: outcome.hostId, label: outcome.label, attempt }
    } finally {
      stop()
    }
  }
}
