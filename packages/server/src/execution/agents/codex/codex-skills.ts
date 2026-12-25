import { MemoryCache } from '@solus/contracts/cache'
import type { PluginCommand } from '@solus/contracts/types'
import { createLogger } from '../../../logger'
import type { CodexAppServerClient } from './codex-agent'
import type { SkillMetadata } from './generated/v2/SkillMetadata'
import type { PluginInstalledResponse } from './generated/v2/PluginInstalledResponse'

const log = createLogger('CodexSkills', 'codex-skills.ts')
const slashSkill = /(^|\n\n)(\s*)\/([a-zA-Z0-9][a-zA-Z0-9:-]*)(?=\s|$)/
type Skill = PluginCommand & { nativeName?: string }
type Commands = { global: Skill[]; project: Skill[] }

function skillCommand(skill: SkillMetadata): Skill {
  const sound = 'pluginId' in skill && skill.pluginId === 'audiogen@openai-curated-remote' && skill.name === 'audiogen:generate-audio'
  return {
    name: sound ? 'sound' : skill.name,
    ...(sound && { nativeName: skill.name }),
    description: skill.interface?.shortDescription || skill.description || '',
    argumentHint: skill.interface?.defaultPrompt,
    kind: 'skill',
    path: skill.path,
  }
}

export class CodexSkills {
  private readonly cache = new MemoryCache<string, Commands>({ ttlMs: 5 * 60 * 1000, maxEntries: 64 })
  private startup?: Promise<void>
  private ready?: () => void

  constructor(private readonly client: CodexAppServerClient) {}

  reset(): void {
    this.ready?.()
    this.startup = undefined
    this.cache.clear()
  }

  async refresh(): Promise<void> {
    this.ready?.()
    const folders = this.cache.keys({ includeStale: true })
    this.cache.clear()
    await Promise.all(folders.map(cwd => this.list(cwd, true)))
  }

  // Local skills are available at initialization. Remote plugins publish a later skills/changed.
  private async waitForPlugins(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.ready = resolve
    const timer = setTimeout(resolve, 2000)
    try {
      const installed = await this.client.request<PluginInstalledResponse, object>('plugin/installed', {}, 2000)
      if (installed.marketplaces.some(m => m.plugins.some(p => p.installed && p.enabled && p.source.type === 'remote'))) await promise
    } catch {
      // Older app-servers can still list local skills.
    } finally {
      clearTimeout(timer)
      this.ready = undefined
    }
  }

  async list(cwd: string, forceReload = false): Promise<Commands> {
    const cached = forceReload ? undefined : this.cache.get(cwd)
    if (cached) return cached
    try {
      await this.client.ensureStarted()
      await (this.startup ??= this.waitForPlugins())
      const { data } = await this.client.request('skills/list', { cwds: [cwd], forceReload })
      const entry = data.find(row => row.cwd === cwd) ?? data[0]
      const commands: Commands = { global: [], project: [] }
      for (const skill of entry?.skills ?? []) {
        if (skill.enabled === false || !skill.name) continue
        const scoped = skill.scope === 'repo' ? commands.project : commands.global
        scoped.push(skillCommand(skill))
      }
      return this.cache.set(cwd, commands)
    } catch (err) {
      log.warn('skills_list_failed', { error: err instanceof Error ? err.message : String(err) })
      return { global: [], project: [] }
    }
  }

  async forPrompt(prompt: string, folders: readonly string[]) {
    const requested = prompt.match(slashSkill)?.[3]
    if (!requested) return
    for (const [index, folder] of folders.entries()) {
      const commands = await this.list(folder)
      const candidates = index === 0 ? [...commands.project, ...commands.global] : commands.project
      const skill = candidates.find(candidate => candidate.name === requested || candidate.nativeName === requested)
      if (skill) {
        const name = skill.nativeName ?? skill.name
        return { name, path: skill.path, text: prompt.replace(slashSkill, (_match, prefix: string, spacing: string) => `${prefix}${spacing}$${name}`) }
      }
    }
  }
}
