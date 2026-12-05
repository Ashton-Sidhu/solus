import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { isGithubToken, parseSkillSource } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'
import { SkillSearch, type SkillSearchOptions } from '../skills.store.svelte'
import type { SkillAddPhase, SkillRowState } from './lib/skill-add-steps'

export class SkillAddFlow {
  readonly search = new SkillSearch()
  query = $state('')
  token = $state('')
  tokenOpen = $state(false)
  private readToken = $state('')
  readonly selected = new SvelteSet<string>()
  batch = $state<RemoteSkill[]>([])
  readonly rowStates = new SvelteMap<string, SkillRowState>()
  readonly rowErrors = new SvelteMap<string, string>()
  installing = $state(false)

  get phase(): SkillAddPhase {
    if (this.batch.length > 0) return this.installing ? 'install' : 'done'
    return this.search.hasSearched && this.search.results.length > 0 ? 'choose' : 'source'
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
    return this.search.results.filter((skill) => this.selected.has(skill.id))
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

  toggle(skill: RemoteSkill, isChosen: boolean): void {
    if (isChosen) this.selected.add(skill.id)
    else this.selected.delete(skill.id)
  }

  async install(installOne: (skill: RemoteSkill, githubToken: string | undefined) => Promise<string | null>): Promise<void> {
    const skills = this.selectedSkills
    if (this.installing || skills.length === 0) return
    this.installing = true
    this.batch = skills
    for (const skill of skills) this.rowStates.set(skill.id, 'queued')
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

  reset(): void {
    this.query = ''
    this.search.cancel()
    this.clearChoice()
    this.closeToken()
    this.readToken = ''
  }

  private clearChoice(): void {
    if (this.installing) return
    this.selected.clear()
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
