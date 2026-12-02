import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { HostApi } from '@solus/client-core/host-api'
import { isGithubToken, parseSkillSource } from '@solus/contracts/skill-types'
import type { RemoteSkill } from '@solus/contracts/types'
import { SkillSearch, type SkillSearchOptions } from '../skills.store.svelte'
import type { SkillAddPhase, SkillRowState } from './lib/skill-add-steps'

/**
 * Adds an installed or profile skill from one field (docs/skills.md): search
 * skills.sh, or read a GitHub repository or a website; choose skills; install
 * them one after another. The token for a private repository lives only here,
 * in memory, until the flow resets; the host uses it for each call and keeps
 * nothing.
 */
export class SkillAddFlow {
  readonly search = new SkillSearch()
  query = $state('')
  token = $state('')
  tokenOpen = $state(false)
  /** The token the shown results were read with, so their install uses it too. */
  private readToken = $state('')
  readonly selected = new SvelteSet<string>()
  /** The skills of the last install, in the order they were chosen. */
  batch = $state<RemoteSkill[]>([])
  readonly rowStates = new SvelteMap<string, SkillRowState>()
  readonly rowErrors = new SvelteMap<string, string>()
  installing = $state(false)

  /** The step the person is on. Install and done follow an install; choose needs results. */
  get phase(): SkillAddPhase {
    if (this.batch.length > 0) return this.installing ? 'install' : 'done'
    return this.search.hasSearched && this.search.results.length > 0 ? 'choose' : 'source'
  }

  /** True when the field names a GitHub repository, the one source a token reads. */
  get namesGithub(): boolean {
    return parseSkillSource(this.query)?.kind === 'github'
  }

  /** The token field is open but the shown state was not read with it yet. */
  get waitingForToken(): boolean {
    return this.tokenOpen && !this.search.searching && !this.search.hasSearched
  }

  /** The shown results were read with a token, which their install uses too. */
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

  /** Installs each chosen skill in turn. `installOne` answers null when the skill installed, else why not. */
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

  /** Back to an empty field: the results, the choice, and the token are gone. */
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

// One flow per host, as each host has one inventory: an install that takes
// minutes keeps its rows when the person leaves the page and comes back.
const flows = new Map<string, SkillAddFlow>()
export function skillAddFlowForHost(serverId: string): SkillAddFlow {
  let flow = flows.get(serverId)
  if (!flow) {
    flow = new SkillAddFlow()
    flows.set(serverId, flow)
  }
  return flow
}
