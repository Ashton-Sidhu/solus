import { generateMachineName } from '@solus/contracts/machine-name'
import {
  cloudMachineAnswers,
  cloudMachinePackagesProblem,
  MAX_CLOUD_MACHINE_NAME_LENGTH,
  parseCloudMachinePackages,
  type CloudMachineAsk,
  type CloudMachineChoice,
} from '@solus/contracts/cloud-machine-card'
import {
  DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES,
  MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH,
  formatManagedHostIdleTimeout,
  type ManagedHostLifecycle,
  type ManagedHostSize,
} from '@solus/contracts/uplink'


export interface CloudMachineFields {
  organizationId: string | null
  name: string
  size: string | null
  idleTimeoutMinutes?: number
  packagesText: string
  setupScript: string
}

export interface CloudMachineFact {
  label: string
  value: string
  missing?: true
  state?: ManagedHostLifecycle | null
}

export function cardTitle(ask: CloudMachineAsk): string {
  if (ask.mode === 'create') return 'Create a cloud machine'
  if (ask.mode === 'edit') return 'Change machine setup'
  return 'Join a machine'
}

export function reviewLabel(ask: CloudMachineAsk): string {
  if (ask.mode === 'create') return 'Review machine…'
  if (ask.mode === 'edit') return 'Edit setup…'
  return 'Choose organization…'
}

export function sheetTitle(ask: CloudMachineAsk): string {
  return ask.mode === 'edit' ? ask.host.name : cardTitle(ask)
}

export function restartsOnSave(ask: CloudMachineAsk): boolean {
  return ask.mode === 'edit' && ask.host.state === 'ready'
}

export function submitLabel(ask: CloudMachineAsk): string {
  if (ask.mode === 'create') return 'Create machine'
  if (ask.mode === 'join') return 'Join machine'
  return restartsOnSave(ask) ? 'Save and restart' : 'Save'
}

export function sizeDetail(size: ManagedHostSize): string {
  const parts = [
    size.cpus !== undefined ? `${size.cpus} CPU` : null,
    size.memoryGb !== undefined ? `${size.memoryGb} GB` : null,
  ].filter((part): part is string => part !== null)
  return parts.length ? parts.join(' · ') : size.detail
}

export function stateLabel(state: ManagedHostLifecycle | null): string {
  if (state === null) return 'Unknown'
  return state.charAt(0).toUpperCase() + state.slice(1)
}

export function scriptLines(script: string): string {
  const count = script.trim() ? script.trimEnd().split('\n').length : 0
  if (count === 0) return 'None'
  return count === 1 ? '1 line' : `${count} lines`
}

const packagesFact = (packages: readonly string[]): string => (packages.length ? packages.join(', ') : 'None')

function initialOrganization(ask: Extract<CloudMachineAsk, { mode: 'create' | 'join' }>): string | null {
  const chosen = ask.mode === 'create' ? ask.draft.organizationId : undefined
  if (chosen && ask.organizations.some((organization) => organization.id === chosen)) return chosen
  return ask.organizations.length === 1 ? ask.organizations[0]!.id : null
}

function initialSize(ask: Extract<CloudMachineAsk, { mode: 'create' }>): string | null {
  const { sizes, defaultSize } = ask.catalog
  const known = (id: string | null | undefined) => (id && sizes.some((size) => size.id === id) ? id : null)
  return known(ask.draft.size) ?? known(defaultSize) ?? sizes[0]?.id ?? null
}

export function initialFields(ask: CloudMachineAsk): CloudMachineFields {
  if (ask.mode === 'edit') {
    const fields: CloudMachineFields = {
      organizationId: null,
      name: '',
      size: null,
      packagesText: ask.current.packages.join(' '),
      setupScript: ask.current.setupScript,
    }
    if (ask.current.idleTimeoutMinutes !== undefined) fields.idleTimeoutMinutes = ask.current.idleTimeoutMinutes
    return fields
  }
  if (ask.mode === 'join') {
    return { organizationId: initialOrganization(ask), name: '', size: null, packagesText: '', setupScript: '' }
  }
  const fields: CloudMachineFields = {
    organizationId: initialOrganization(ask),
    name: ask.draft.name ?? '',
    size: initialSize(ask),
    packagesText: (ask.draft.packages ?? []).join(' '),
    setupScript: ask.draft.setupScript ?? '',
  }
  if (ask.draft.idleTimeoutMinutes !== undefined) fields.idleTimeoutMinutes = ask.draft.idleTimeoutMinutes
  return fields
}

export function cardFacts(ask: CloudMachineAsk, fields: CloudMachineFields, defaultName?: string): CloudMachineFact[] {
  if (ask.mode === 'edit') {
    const facts: CloudMachineFact[] = [
      { label: 'Machine', value: ask.host.name },
      { label: 'State', value: stateLabel(ask.host.state), state: ask.host.state },
      { label: 'Packages', value: packagesFact(parseCloudMachinePackages(fields.packagesText)) },
      { label: 'Setup script', value: scriptLines(fields.setupScript) },
    ]
    if (fields.idleTimeoutMinutes !== undefined) {
      facts.push({ label: 'Sleep after inactivity', value: formatManagedHostIdleTimeout(fields.idleTimeoutMinutes) })
    }
    return facts
  }
  const organization = ask.organizations.find((row) => row.id === fields.organizationId)
  const organizationFact: CloudMachineFact = organization
    ? { label: 'Organization', value: organization.name }
    : { label: 'Organization', value: 'Choose one', missing: true }
  if (ask.mode === 'join') return [{ label: 'Address', value: ask.address }, organizationFact]
  const facts: CloudMachineFact[] = [organizationFact, { label: 'Name', value: fields.name.trim() || defaultName || generateMachineName() }]
  const size = ask.catalog.sizes.find((row) => row.id === fields.size)
  if (size) facts.push({ label: 'Size', value: `${size.label} · ${sizeDetail(size)}` })
  if (fields.idleTimeoutMinutes !== undefined) {
    facts.push({ label: 'Sleep after inactivity', value: formatManagedHostIdleTimeout(fields.idleTimeoutMinutes) })
  }
  if (ask.catalog.supportsPackages) {
    facts.push({ label: 'Packages', value: packagesFact(parseCloudMachinePackages(fields.packagesText)) })
  }
  if (ask.catalog.supportsSetupScript && fields.setupScript.trim()) {
    facts.push({ label: 'Setup script', value: scriptLines(fields.setupScript) })
  }
  return facts
}

export function asksOrganization(ask: CloudMachineAsk): boolean {
  return ask.mode === 'join' || (ask.mode === 'create' && ask.organizations.length > 1)
}

const offersPackages = (ask: CloudMachineAsk) => ask.mode === 'edit' || (ask.mode === 'create' && ask.catalog.supportsPackages)
const offersSetupScript = (ask: CloudMachineAsk) => ask.mode === 'edit' || (ask.mode === 'create' && ask.catalog.supportsSetupScript)

export function sheetOffers(ask: CloudMachineAsk) {
  return {
    packages: offersPackages(ask),
    setupScript: offersSetupScript(ask),
    idleTimeout: ask.mode !== 'join',
    name: ask.mode === 'create',
    sizes: ask.mode === 'create' && ask.catalog.sizes.length > 1,
  }
}

export function effectiveIdleTimeoutMinutes(fields: Pick<CloudMachineFields, 'idleTimeoutMinutes'>): number {
  return fields.idleTimeoutMinutes ?? DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES
}

export function packagesProblem(ask: CloudMachineAsk, fields: CloudMachineFields): string | null {
  return offersPackages(ask) ? cloudMachinePackagesProblem(parseCloudMachinePackages(fields.packagesText)) : null
}

export function fieldsProblem(ask: CloudMachineAsk, fields: CloudMachineFields): string | null {
  if (ask.mode !== 'edit' && !ask.organizations.some((organization) => organization.id === fields.organizationId)) {
    return 'Choose an organization.'
  }
  if (ask.mode === 'create') {
    if (fields.name.trim().length > MAX_CLOUD_MACHINE_NAME_LENGTH) return `A name has at most ${MAX_CLOUD_MACHINE_NAME_LENGTH} characters.`
    if (ask.catalog.sizes.length > 0 && !ask.catalog.sizes.some((size) => size.id === fields.size)) return 'Choose a size.'
  }
  const packages = packagesProblem(ask, fields)
  if (packages) return packages
  if (offersSetupScript(ask) && fields.setupScript.length > MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH) {
    return `A setup script has at most ${MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH} characters.`
  }
  return null
}

export function chosenAnswers(ask: CloudMachineAsk, fields: CloudMachineFields): Record<string, string> {
  const choice: CloudMachineChoice = {}
  if (ask.mode !== 'edit' && fields.organizationId) choice.organizationId = fields.organizationId
  if (ask.mode === 'create') {
    const name = fields.name.trim()
    if (name) choice.name = name
    if (fields.size) choice.size = fields.size
  }
  if (offersPackages(ask)) choice.packages = parseCloudMachinePackages(fields.packagesText)
  if (offersSetupScript(ask)) choice.setupScript = fields.setupScript
  if (ask.mode !== 'join' && fields.idleTimeoutMinutes !== undefined) choice.idleTimeoutMinutes = fields.idleTimeoutMinutes
  return cloudMachineAnswers({ status: 'chosen', choice })
}

export const declinedAnswers = (): Record<string, string> => cloudMachineAnswers({ status: 'declined' })
