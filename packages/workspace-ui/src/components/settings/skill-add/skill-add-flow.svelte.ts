import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { isGithubToken, parseSkillSource } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'
import { SkillSearch, type SkillSearchOptions } from '../skills.store.svelte'
import type { SkillAddPhase, SkillRowState } from './lib/skill-add-steps'
import { SkillPreviews } from '../skill-browser/skill-previews.svelte'
import { PopularSkills } from './popular-skills.svelte'

type InstallOne = (skill: RemoteSkill, githubToken: string | undefined) => Promise<string | null>

export class SkillAddFlow {
  readonly search = new SkillSearch()
  readonly popular = new PopularSkills()
  readonly previews = new SkillPreviews()
  query = $state('')
  token = $state('')
  tokenOpen = $state(false)
  private readToken = $state('')
  readonly selected = new SvelteSet<string>()
  openSkillId = $state<string | null>(null)
  batch = $state<RemoteSkill[]>([])
  readonly rowStates = new SvelteMap<string, SkillRowState>()
  readonly rowErrors = new SvelteMap<string, string>()
  installing = $state(false)

  get phase(): SkillAddPhase {
    if (this.batch.length > 0) return this.installing ? 'install' : 'done'
    if (this.search.hasSearched && this.search.results.length > 0) return 'choose'
    return this.offersPopular && (this.openSkillId !== null || this.selected.size > 0) ? 'choose' : 'source'
  }

  get offersPopular(): boolean {
    return !this.query.trim() && this.popular.skills.length > 0
  }

  get isBrowsing(): boolean {
    return !this.query.trim() && this.batch.length === 0 && this.openSkillId === null
  }

  get skills(): RemoteSkill[] {
    if (this.batch.length > 0) return this.batch
    return this.offersPopular ? this.popular.skills : this.search.results
  }

  get shownSkill(): RemoteSkill | null {
    if (this.isBrowsing) return null
    const skills = this.skills
    const inState = (state: SkillRowState) => this.batch.find((skill) => this.rowStates.get(skill.id) === state)
    return skills.find((skill) => skill.id === this.openSkillId) ?? inState('failed') ?? inState('working') ?? skills[0] ?? null
  }

  get namesGithub(): boolean {
    return parseSkillSource(this.query)?.kind === 'github'
  }

  get waitingForToken(): boolean {
    return this.tokenOpen && !this.search.searching && !this.search.hasSearched
  }

  get readWithToken(): boolean {
    return this.readToken !== ''
  }

  get tokenIsValid(): boolean {
    return isGithubToken(this.token.trim())
  }

  get selectedSkills(): RemoteSkill[] {
    return this.skills.filter((skill) => this.selected.has(skill.id))
  }

  setQuery(value: string): void {
    this.query = value
    this.clearChoice()
    this.search.cancel()
    if (!this.namesGithub) this.closeToken()
  }

  openToken(): void {
    this.tokenOpen = true
  }

  closeToken(): void {
    this.tokenOpen = false
    this.token = ''
  }

  async read(api: Pick<HostApi, 'skillsSearch' | 'skillsFromSource'>, options: SkillSearchOptions): Promise<void> {
    this.clearChoice()
    const githubToken = this.namesGithub && this.tokenOpen && this.tokenIsValid ? this.token.trim() : undefined
    await this.search.search(api, this.query, { ...options, githubToken })
    if (this.search.hasSearched) this.readToken = githubToken ?? ''
  }

  tokenFor(skill: RemoteSkill): string | undefined {
    return this.readToken && skill.repo === this.search.source ? this.readToken : undefined
  }

  open(skill: RemoteSkill): void {
    this.openSkillId = skill.id
  }

  closeSkill(): void {
    this.openSkillId = null
  }

  toggle(skill: RemoteSkill, isChosen: boolean): void {
    if (isChosen) this.selected.add(skill.id)
    else this.selected.delete(skill.id)
  }

  async install(installOne: InstallOne): Promise<void> {
    const skills = this.selectedSkills
    if (this.installing || skills.length === 0) return
    this.batch = skills
    this.openSkillId = null
    await this.installEach(skills, installOne)
  }

  async retry(skill: RemoteSkill, installOne: InstallOne): Promise<void> {
    if (this.installing) return
    await this.installEach([skill], installOne)
  }

  clearSelection(): void {
    this.selected.clear()
  }

  reset(): void {
    this.query = ''
    this.search.cancel()
    this.clearChoice()
    this.closeToken()
    this.readToken = ''
    this.previews.clear()
  }

  private async installEach(skills: RemoteSkill[], installOne: InstallOne): Promise<void> {
    this.installing = true
    for (const skill of skills) {
      this.rowStates.set(skill.id, 'queued')
      this.rowErrors.delete(skill.id)
    }
    try {
      for (const skill of skills) {
        this.rowStates.set(skill.id, 'working')
        const error = await installOne(skill, this.readToken || undefined).catch(() => 'Could not install the skill. Try again.')
        this.rowStates.set(skill.id, error ? 'failed' : 'done')
        if (error) this.rowErrors.set(skill.id, error)
      }
    } finally {
      this.installing = false
    }
  }

  private clearChoice(): void {
    if (this.installing) return
    this.selected.clear()
    this.openSkillId = null
    this.batch = []
    this.rowStates.clear()
    this.rowErrors.clear()
  }
}


const flows = new Map<string, SkillAddFlow>()
export function skillAddFlowForHost(serverId: string): SkillAddFlow {
  let flow = flows.get(serverId)
  if (!flow) {
    flow = new SkillAddFlow()
    flows.set(serverId, flow)
  }
  return flow
}
