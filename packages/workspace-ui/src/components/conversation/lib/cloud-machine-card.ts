import {
  cloudMachineAnswers,
  cloudMachinePackagesProblem,
  MAX_CLOUD_MACHINE_NAME_LENGTH,
  parseCloudMachinePackages,
  type CloudMachineAsk,
  type CloudMachineChoice,
  type CloudMachineOrganization,
} from '@solus/contracts/cloud-machine-card'
import {
  DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES,
  MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH,
  formatManagedHostIdleTimeout,
  type ManagedHostCatalog,
} from '@solus/contracts/uplink'
import { generateMachineName } from '@solus/contracts/machine-name'
import { defaultSize, sizeSummary } from '../../onboarding/lib/cloud-compute'
import { managedHostLifecycleLabel } from '../../servers/lib/managed-host'


export interface CloudMachineForm {
  organizationId: string
  name: string
  sizeId: string | null
  idleTimeoutMinutes: number
  packages: string
  setupScript: string
}

export interface CloudMachineFact {
  label: string
  value: string
  isMissing?: boolean
}

export type CloudMachineField = 'organization' | 'name' | 'packages' | 'setupScript'

export type CloudMachineSubmit =
  | { ok: true; answers: Record<string, string> }
  | { ok: false; field: CloudMachineField; problem: string }

export function cloudMachineCardTitle(ask: CloudMachineAsk): string {
  if (ask.mode === 'create') return 'Create a cloud machine'
  if (ask.mode === 'edit') return 'Change machine setup'
  return 'Join a machine'
}

export function cloudMachineReviewLabel(ask: CloudMachineAsk): string | null {
  if (ask.mode === 'create') return 'Review machine…'
  if (ask.mode === 'edit') return 'Edit setup…'
  return null
}

export function cloudMachineSubmitLabel(ask: CloudMachineAsk): string {
  if (ask.mode === 'create') return 'Create machine'
  if (ask.mode === 'edit') return restartsMachine(ask) ? 'Save and restart' : 'Save'
  return 'Join machine'
}

export function restartsMachine(ask: CloudMachineAsk): boolean {
  return ask.mode === 'edit' && ask.host.state === 'ready'
}

export function initialSizeId(catalog: ManagedHostCatalog, draftSize: string | undefined): string | null {
  if (draftSize && catalog.sizes.some((size) => size.id === draftSize)) return draftSize
  return defaultSize(catalog)?.id ?? null
}

function initialOrganizationId(organizations: readonly CloudMachineOrganization[], draftId: string | undefined): string {
  if (draftId && organizations.some((organization) => organization.id === draftId)) return draftId
  return organizations.length === 1 ? organizations[0].id : ''
}

export function initialCloudMachineForm(ask: CloudMachineAsk): CloudMachineForm {
  if (ask.mode === 'create') {
    return {
      organizationId: initialOrganizationId(ask.organizations, ask.draft.organizationId),
      name: ask.draft.name ?? '',
      sizeId: initialSizeId(ask.catalog, ask.draft.size),
      idleTimeoutMinutes: ask.draft.idleTimeoutMinutes ?? DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES,
      packages: (ask.draft.packages ?? []).join(' '),
      setupScript: ask.draft.setupScript ?? '',
    }
  }
  if (ask.mode === 'edit') {
    return {
      organizationId: '',
      name: '',
      sizeId: null,
      idleTimeoutMinutes: ask.current.idleTimeoutMinutes ?? DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES,
      packages: ask.current.packages.join(' '),
      setupScript: ask.current.setupScript,
    }
  }
  return { organizationId: initialOrganizationId(ask.organizations, undefined), name: '', sizeId: null, idleTimeoutMinutes: DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES, packages: '', setupScript: '' }
}

export function setupScriptSummary(script: string): string {
  const text = script.trim()
  if (!text) return 'None'
  const lines = text.split('\n').length
  return lines === 1 ? '1 line' : `${lines} lines`
}

function packagesSummary(packages: readonly string[]): string {
  return packages.length > 0 ? packages.join(', ') : 'None'
}

export function cloudMachineFacts(ask: CloudMachineAsk, defaultName?: string): CloudMachineFact[] {
  if (ask.mode === 'create') {
    const organization = ask.organizations.find((entry) => entry.id === initialOrganizationId(ask.organizations, ask.draft.organizationId)) ?? null
    const size = ask.catalog.sizes.find((entry) => entry.id === initialSizeId(ask.catalog, ask.draft.size)) ?? null
    const facts: CloudMachineFact[] = [
      organization ? { label: 'Organization', value: organization.name } : { label: 'Organization', value: 'Choose one', isMissing: true },
      { label: 'Name', value: ask.draft.name?.trim() || defaultName || generateMachineName() },
      { label: 'Size', value: size ? `${size.label} · ${sizeSummary(size)}` : 'Default' },
    ]
    if (ask.draft.idleTimeoutMinutes !== undefined) {
      facts.push({ label: 'Sleep after inactivity', value: formatManagedHostIdleTimeout(ask.draft.idleTimeoutMinutes) })
    }
    if (ask.catalog.supportsPackages) facts.push({ label: 'Packages', value: packagesSummary(ask.draft.packages ?? []) })
    return facts
  }
  if (ask.mode === 'edit') {
    const facts: CloudMachineFact[] = [
      { label: 'Machine', value: ask.host.name },
      { label: 'State', value: ask.host.state ? managedHostLifecycleLabel(ask.host.state) : 'Unknown' },
      { label: 'Packages', value: packagesSummary(ask.current.packages) },
      { label: 'Setup script', value: setupScriptSummary(ask.current.setupScript) },
    ]
    if (ask.current.idleTimeoutMinutes !== undefined) {
      facts.push({ label: 'Sleep after inactivity', value: formatManagedHostIdleTimeout(ask.current.idleTimeoutMinutes) })
    }
    return facts
  }
  const facts: CloudMachineFact[] = [{ label: 'Address', value: ask.address }]
  if (ask.organizations.length === 1) facts.push({ label: 'Organization', value: ask.organizations[0].name })
  return facts
}

export function cloudMachineSubmit(ask: CloudMachineAsk, form: CloudMachineForm): CloudMachineSubmit {
  const choice: CloudMachineChoice = {}
  if (ask.mode !== 'edit') {
    if (!ask.organizations.some((organization) => organization.id === form.organizationId)) {
      return { ok: false, field: 'organization', problem: 'Choose an organization.' }
    }
    choice.organizationId = form.organizationId
  }
  if (ask.mode === 'create') {
    const name = form.name.trim()
    if (name.length > MAX_CLOUD_MACHINE_NAME_LENGTH) {
      return { ok: false, field: 'name', problem: `The name is too long. Keep it under ${MAX_CLOUD_MACHINE_NAME_LENGTH} characters.` }
    }
    if (name) choice.name = name
    if (form.sizeId && ask.catalog.sizes.some((size) => size.id === form.sizeId)) choice.size = form.sizeId
  }
  if (ask.mode !== 'join') {
    const takesPackages = ask.mode === 'edit' || ask.catalog.supportsPackages
    const takesSetupScript = ask.mode === 'edit' || ask.catalog.supportsSetupScript
    if (takesPackages) {
      const packages = parseCloudMachinePackages(form.packages)
      const problem = cloudMachinePackagesProblem(packages)
      if (problem) return { ok: false, field: 'packages', problem }
      choice.packages = packages
    }
    if (takesSetupScript) {
      const setupScript = form.setupScript.trim()
      if (setupScript.length > MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH) {
        return { ok: false, field: 'setupScript', problem: `The setup script is too long. Keep it under ${MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH / 1024} KB.` }
      }
      choice.setupScript = setupScript
    }
    const baselineTimeout = ask.mode === 'create' ? ask.draft.idleTimeoutMinutes : ask.current.idleTimeoutMinutes
    if (form.idleTimeoutMinutes !== (baselineTimeout ?? DEFAULT_MANAGED_HOST_IDLE_TIMEOUT_MINUTES) || baselineTimeout !== undefined) {
      choice.idleTimeoutMinutes = form.idleTimeoutMinutes
    }
  }
  return { ok: true, answers: cloudMachineAnswers({ status: 'chosen', choice }) }
}
