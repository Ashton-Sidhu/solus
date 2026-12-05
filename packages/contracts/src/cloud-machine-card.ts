import {
  MANAGED_HOST_PACKAGE_PATTERN,
  MAX_MANAGED_HOST_PACKAGES,
  MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH,
  managedHostIdleTimeoutSchema,
  type ManagedHostCatalog,
  type ManagedHostLifecycle,
} from './uplink'


export const MAX_CLOUD_MACHINE_NAME_LENGTH = 120

export interface CloudMachineOrganization {
  id: string
  name: string
}

export interface CloudMachineDraft {
  organizationId?: string
  name?: string
  size?: string
  packages?: string[]
  setupScript?: string
  idleTimeoutMinutes?: number
}

export interface CloudMachineTarget {
  hostId: string
  name: string
  state: ManagedHostLifecycle | null
  size: string | null
}

export type CloudMachineAsk =
  | { mode: 'create'; reason: string; organizations: CloudMachineOrganization[]; catalog: ManagedHostCatalog; draft: CloudMachineDraft }
  | { mode: 'edit'; reason: string; host: CloudMachineTarget; current: { packages: string[]; setupScript: string; idleTimeoutMinutes?: number } }
  | { mode: 'join'; reason: string; organizations: CloudMachineOrganization[]; address: string }

export interface CloudMachineChoice {
  organizationId?: string
  name?: string
  size?: string
  packages?: string[]
  setupScript?: string
  idleTimeoutMinutes?: number
}

export type CloudMachineAnswer = { status: 'chosen'; choice: CloudMachineChoice } | { status: 'declined' }

export function cloudMachineAnswers(answer: CloudMachineAnswer): Record<string, string> {
  if (answer.status === 'declined') return { status: 'declined' }
  const answers: Record<string, string> = { status: 'chosen' }
  const { organizationId, name, size, packages, setupScript, idleTimeoutMinutes } = answer.choice
  if (organizationId !== undefined) answers.organizationId = organizationId
  if (name !== undefined) answers.name = name
  if (size !== undefined) answers.size = size
  if (packages !== undefined) answers.packages = packages.join(' ')
  if (setupScript !== undefined) answers.setupScript = setupScript
  if (idleTimeoutMinutes !== undefined) answers.idleTimeoutMinutes = String(idleTimeoutMinutes)
  return answers
}

export function parseCloudMachinePackages(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean)
}

export function cloudMachinePackagesProblem(packages: readonly string[]): string | null {
  if (packages.length > MAX_MANAGED_HOST_PACKAGES) return `A machine takes at most ${MAX_MANAGED_HOST_PACKAGES} packages.`
  const bad = packages.find((name) => !MANAGED_HOST_PACKAGE_PATTERN.test(name))
  return bad ? `"${bad}" is not a package name.` : null
}

export function readCloudMachineAnswer(ask: CloudMachineAsk, answers: Record<string, string>): CloudMachineAnswer | null {
  if (answers.status === 'declined') return { status: 'declined' }
  if (answers.status !== 'chosen') return null
  const choice: CloudMachineChoice = {}
  if (ask.mode !== 'edit') {
    const organizationId = answers.organizationId
    if (!organizationId || !ask.organizations.some((organization) => organization.id === organizationId)) return null
    choice.organizationId = organizationId
  }
  if (ask.mode === 'create') {
    const name = answers.name?.trim()
    if (name) {
      if (name.length > MAX_CLOUD_MACHINE_NAME_LENGTH) return null
      choice.name = name
    }
    if (answers.size !== undefined) {
      if (!ask.catalog.sizes.some((size) => size.id === answers.size)) return null
      choice.size = answers.size
    }
  }
  if (ask.mode !== 'join') {
    if (answers.packages !== undefined) {
      const packages = parseCloudMachinePackages(answers.packages)
      if (cloudMachinePackagesProblem(packages)) return null
      choice.packages = packages
    }
    if (answers.setupScript !== undefined) {
      if (answers.setupScript.length > MAX_MANAGED_HOST_SETUP_SCRIPT_LENGTH) return null
      choice.setupScript = answers.setupScript
    }
    if (answers.idleTimeoutMinutes !== undefined) {
      const parsed = managedHostIdleTimeoutSchema.safeParse(Number(answers.idleTimeoutMinutes))
      if (!parsed.success || answers.idleTimeoutMinutes.trim() === '') return null
      choice.idleTimeoutMinutes = parsed.data
    }
  }
  return { status: 'chosen', choice }
}
