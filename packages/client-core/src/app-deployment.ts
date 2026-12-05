import type { AppAccessMode, AppAccessSubject, AppDeploymentView, AppPlatformKind, AppPublishPlace, AppPublishPlaces, AppPublishRequest, AppVisitorRole } from '@solus/contracts/app-deployments'


export interface DeploymentPlace {
  platform: AppPlatformKind
  hostId: string | null
}

const HOST_PLACE_PREFIX = 'host:'

export function deploymentPlaceValue(place: DeploymentPlace): string {
  return place.hostId === null ? place.platform : `${HOST_PLACE_PREFIX}${place.hostId}`
}

export function deploymentPlaceOf(value: string): DeploymentPlace {
  if (value.startsWith(HOST_PLACE_PREFIX)) return { platform: 'docker', hostId: value.slice(HOST_PLACE_PREFIX.length) }
  return { platform: value === 'solus-cloud' ? 'solus-cloud' : 'docker', hostId: null }
}

export const UNKNOWN_PUBLISH_PLACES: AppPublishPlaces = {
  places: [{ platform: 'docker', host: null, problem: null }, { platform: 'solus-cloud', host: null, problem: null }],
  hasTailscaleKey: true,
  canNamePeople: true,
}

function placeOf(place: AppPublishPlace): DeploymentPlace {
  return { platform: place.platform, hostId: place.host?.id ?? null }
}

function placeLabel(place: AppPublishPlace): string {
  if (place.platform === 'solus-cloud') return 'Solus Cloud'
  return place.host ? `Docker on ${place.host.label}` : 'Docker on the host of the app'
}

export function deploymentPlaceOptions(places: readonly AppPublishPlace[]): { value: string; label: string }[] {
  return places.map((place) => ({ value: deploymentPlaceValue(placeOf(place)), label: placeLabel(place) }))
}

export function deploymentPlaceProblem(places: readonly AppPublishPlace[], choice: DeploymentPlace): string | null {
  return places.find((place) => deploymentPlaceValue(placeOf(place)) === deploymentPlaceValue(choice))?.problem ?? null
}

export const DEPLOYMENT_ACCESS_OPTIONS = [
  { value: 'link', label: 'People with the link' },
  { value: 'people', label: 'People you name' },
  { value: 'public', label: 'Everyone' },
] as const satisfies readonly { value: AppAccessMode; label: string }[]

export const DEPLOYMENT_ROLE_OPTIONS = [
  { value: 'editor', label: 'Use the app' },
  { value: 'viewer', label: 'Read only' },
] as const satisfies readonly { value: AppVisitorRole; label: string }[]

export function deploymentPlaceLabel(deployment: Pick<AppDeploymentView, 'platform' | 'host'>): string {
  if (deployment.platform === 'solus-cloud') return 'Solus Cloud'
  return deployment.host ? `Docker on ${deployment.host.label}` : 'Docker'
}

export function deploymentAccessText(access: AppAccessMode): string {
  switch (access) {
    case 'link': return 'Only a person who has the link opens the app.'
    case 'people': return 'Only you and the people, teams, and organizations that you name open the app. Each one signs in to Solus.'
    case 'public': return 'Each person who has the address opens the app.'
  }
}

export function hasOneVisitorRole(access: AppAccessMode): boolean {
  return access !== 'people'
}

export function deploymentRoleText(role: AppVisitorRole): string {
  return role === 'editor' ? 'A visitor reads and changes the data of the copy.' : 'A visitor reads the data of the copy and changes nothing.'
}

export interface DeploymentChoices extends DeploymentPlace {
  tailscaleAddress: boolean
  access: AppAccessMode
  role: AppVisitorRole
  subjects: AppAccessSubject[]
}

export const DEFAULT_DEPLOYMENT_CHOICES: DeploymentChoices = { platform: 'docker', hostId: null, tailscaleAddress: false, access: 'link', role: 'editor', subjects: [] }

export function offersTailscaleAddress(platform: AppPlatformKind): boolean {
  return platform === 'docker'
}

export function firstPublishRequest(appId: string, choices: DeploymentChoices): AppPublishRequest {
  const { hostId, subjects, ...rest } = choices
  const request: AppPublishRequest = { appId, ...rest, tailscaleAddress: offersTailscaleAddress(choices.platform) && choices.tailscaleAddress }
  if (hostId !== null) request.hostId = hostId
  if (choices.access === 'people') request.subjects = subjects
  return request
}

export type DeploymentChange =
  | { kind: 'again' }
  | { kind: 'access'; access: AppAccessMode }
  | { kind: 'role'; role: AppVisitorRole }
  | { kind: 'people'; subjects: AppAccessSubject[] }
  | { kind: 'tailscale'; isOn: boolean }
  | { kind: 'new-link' }
  /** "Update when secrets change" (docs/plans/password-vault.md §8.2). */
  | { kind: 'secret-updates'; isOn: boolean }

export function publishAgainRequest(
  appId: string,
  deployment: Pick<AppDeploymentView, 'platform' | 'host' | 'tailscaleAddress' | 'access' | 'role'>,
  change: DeploymentChange,
): AppPublishRequest {
  const request: AppPublishRequest = { appId, platform: deployment.platform, tailscaleAddress: deployment.tailscaleAddress, access: deployment.access, role: deployment.role }
  if (deployment.host) request.hostId = deployment.host.id
  switch (change.kind) {
    case 'again': return request
    case 'access': return { ...request, access: change.access }
    case 'role': return { ...request, role: change.role }
    case 'people': return { ...request, access: 'people', subjects: change.subjects }
    case 'tailscale': return { ...request, tailscaleAddress: change.isOn }
    case 'new-link': return { ...request, newLink: true }
    case 'secret-updates': return { ...request, updateOnSecretChange: change.isOn }
  }
}

export type DeploymentState = 'running' | 'not-answering' | 'stopped' | 'host-unreachable'

export function deploymentState(deployment: Pick<AppDeploymentView, 'running' | 'status' | 'host'>): DeploymentState {
  if (deployment.host && !deployment.host.isReachable) return 'host-unreachable'
  if (!deployment.running) return 'stopped'
  return deployment.status ? 'running' : 'not-answering'
}

export function deploymentStateText(deployment: Pick<AppDeploymentView, 'running' | 'status' | 'version' | 'platform' | 'host'>): string {
  const place = deploymentPlaceLabel(deployment)
  switch (deploymentState(deployment)) {
    case 'host-unreachable': return `The host of the app does not reach ${deployment.host?.label ?? 'the other host'}. The copy can still run there.`
    case 'running': return `Version ${deployment.status?.activeVersion ?? deployment.version} runs in ${place}`
    case 'not-answering': return `The copy in ${place} does not answer`
    case 'stopped': return `The container in ${place} does not run. Publish to start it.`
  }
}

export function deploymentCallsText(deployment: Pick<AppDeploymentView, 'status'>): string | null {
  const { status } = deployment
  if (!status) return null
  if (status.calls24h === 0) return 'No calls in 24 h'
  const calls = `${status.calls24h} ${status.calls24h === 1 ? 'call' : 'calls'} in 24 h`
  return status.failed24h > 0 ? `${calls} · ${status.failed24h} failed` : calls
}

export function versionToPublish(deployment: Pick<AppDeploymentView, 'version'>, activeVersion: number | null): number | null {
  return activeVersion !== null && activeVersion !== deployment.version ? activeVersion : null
}

export interface DeploymentQuestion {
  title: string
  detail: string
  confirm: string
}

export function deploymentChangeQuestion(change: DeploymentChange, deployment: Pick<AppDeploymentView, 'version'>, activeVersion: number | null): DeploymentQuestion | null {
  const version = versionToPublish(deployment, activeVersion)
  const also = version === null ? '' : ` This also publishes version ${version}.`
  switch (change.kind) {
    case 'again': return null
    case 'access':
      if (change.access === 'public') return { title: 'Make the app public?', detail: `Each person who has the address opens the app, with no link.${also}`, confirm: 'Make public' }
      if (change.access === 'people') return { title: 'Open the app only to people you name?', detail: `Each visitor signs in to Solus. A visitor who came in with the link is out.${also}`, confirm: 'Change' }
      return version === null ? null : { title: 'Make the app private?', detail: `Only a person who has the link opens the app.${also}`, confirm: 'Make private' }
    case 'people':
      return version === null ? null : { title: 'Change who opens the app?', detail: `Only you and the ones you name open the app.${also}`, confirm: 'Change' }
    case 'role':
      return version === null ? null : { title: 'Change what a visitor does?', detail: `${deploymentRoleText(change.role)}${also}`, confirm: 'Change' }
    case 'tailscale':
      return {
        title: change.isOn ? 'Turn on the Tailscale address?' : 'Turn off the Tailscale address?',
        detail: `The container starts again${change.isOn ? ', and the app gets an address on your tailnet' : ', and the address on your tailnet stops'}. The data stays.${also}`,
        confirm: change.isOn ? 'Turn on' : 'Turn off',
      }
    case 'new-link':
      return { title: 'Make a new link?', detail: `The old link stops, and each visitor who came in with it is out.${also}`, confirm: 'New link' }
    case 'secret-updates':
      return version === null ? null : { title: change.isOn ? 'Update the copy when a secret changes?' : 'Stop updates when a secret changes?', detail: `The setting is saved with a publish.${also}`, confirm: 'Change' }
  }
}

export const UNPUBLISH_QUESTION: DeploymentQuestion = {
  title: 'Unpublish the app?',
  detail: 'The copy and the data it holds are removed. The app in Solus does not change. This cannot be undone.',
  confirm: 'Unpublish',
}

export function publishRefusalText(receipt: { active: boolean; error: string | null; deployment: Pick<AppDeploymentView, 'version'> }): string | null {
  if (receipt.active) return null
  return `The new version did not start in the copy: ${receipt.error ?? 'no reason given'}. Version ${receipt.deployment.version} still runs there.`
}

export function isHostOnlyAddress(address: string | null): boolean {
  if (!address) return false
  try {
    const { hostname } = new URL(address)
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  } catch {
    return false
  }
}

export function deploymentAddressText(address: string): string {
  return address.replace(/^https?:\/\//, '')
}

export function deploymentAddressNote(deployment: Pick<AppDeploymentView, 'address' | 'host'>): string | null {
  if (!isHostOnlyAddress(deployment.address)) return null
  return `This address opens only on ${deployment.host?.label ?? 'the host of the app'}. Turn on the Tailscale address to open the app from your other devices.`
}


export interface SubjectDirectory {
  organization: { id: string; name: string }
  teams: readonly { id: string; name: string; memberCount: number }[]
  members: readonly { id: string; name: string; email?: string }[]
}

type Subject = AppAccessSubject['subject']

function sameSubject(a: Subject, b: Subject): boolean {
  return a.kind === b.kind && a.id === b.id
}

export interface SubjectRow {
  subject: Subject
  name: string
  detail: string
  role: AppVisitorRole
}

function describeSubject(subject: Subject, directory: SubjectDirectory | null): { name: string; detail: string } {
  if (subject.kind === 'organization') {
    return subject.id === directory?.organization.id ? { name: directory.organization.name, detail: 'Organization' } : { name: 'Another organization', detail: 'Organization' }
  }
  if (subject.kind === 'team') {
    const team = directory?.teams.find((candidate) => candidate.id === subject.id)
    return team ? { name: team.name, detail: `Team · ${team.memberCount} ${team.memberCount === 1 ? 'person' : 'people'}` } : { name: 'A team', detail: 'Team' }
  }
  const member = directory?.members.find((candidate) => candidate.id === subject.id)
  return member ? { name: member.name, detail: member.email ?? '' } : { name: 'Former member', detail: '' }
}

export function subjectRows(subjects: readonly AppAccessSubject[], directory: SubjectDirectory | null): SubjectRow[] {
  const order = { organization: 0, team: 1, user: 2 } as const
  return subjects
    .map(({ subject, role }) => ({ subject, role, ...describeSubject(subject, directory) }))
    .sort((a, b) => order[a.subject.kind] - order[b.subject.kind] || a.name.localeCompare(b.name))
}

export function subjectCandidates(subjects: readonly AppAccessSubject[], directory: SubjectDirectory | null, ownerKey: string | null, query = ''): Omit<SubjectRow, 'role'>[] {
  if (!directory) return []
  const all: Subject[] = [
    { kind: 'organization', id: directory.organization.id },
    ...directory.teams.map((team): Subject => ({ kind: 'team', id: team.id })),
    ...directory.members.filter((member) => member.id !== ownerKey).map((member): Subject => ({ kind: 'user', id: member.id })),
  ]
  const needle = query.trim().toLowerCase()
  return all
    .filter((subject) => !subjects.some((entry) => sameSubject(entry.subject, subject)))
    .map((subject) => ({ subject, ...describeSubject(subject, directory) }))
    .filter((row) => !needle || row.name.toLowerCase().includes(needle) || row.detail.toLowerCase().includes(needle))
}

export function withSubject(subjects: readonly AppAccessSubject[], subject: Subject, role: AppVisitorRole): AppAccessSubject[] {
  return [...subjects.filter((entry) => !sameSubject(entry.subject, subject)), { subject, role }]
}

export function withoutSubject(subjects: readonly AppAccessSubject[], subject: Subject): AppAccessSubject[] {
  return subjects.filter((entry) => !sameSubject(entry.subject, subject))
}

export function subjectsSummary(subjects: readonly AppAccessSubject[]): string {
  const count = (kind: Subject['kind']) => subjects.filter((entry) => entry.subject.kind === kind).length
  const parts = [
    count('user') > 0 ? `${count('user')} ${count('user') === 1 ? 'person' : 'people'}` : null,
    count('team') > 0 ? `${count('team')} ${count('team') === 1 ? 'team' : 'teams'}` : null,
    count('organization') > 0 ? (count('organization') === 1 ? 'the organization' : `${count('organization')} organizations`) : null,
  ].filter((part) => part !== null)
  return parts.length > 0 ? parts.join(' · ') : 'Only you'
}

export function sameSubjects(a: readonly AppAccessSubject[], b: readonly AppAccessSubject[]): boolean {
  return a.length === b.length && a.every((entry) => b.some((other) => sameSubject(entry.subject, other.subject) && entry.role === other.role))
}

/** What the copy shows about a vault item that changed (docs/plans/password-vault.md §8.2), or null. */
export function secretUpdateText(update: AppDeploymentView['secretUpdate']): { tone: 'warning' | 'error'; text: string } | null {
  if (!update) return null
  if (update.status === 'pending') return { tone: 'warning', text: 'A secret changed. Publish again to send it to the copy.' }
  return { tone: 'error', text: `Secret update failed: ${update.reason} The copy runs with the secrets it had.` }
}
