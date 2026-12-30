import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentSlashCommand, PluginCommand, PluginCommandsResult } from '@solus/contracts/types'
import { MemoryCache } from '@solus/contracts/cache'

export const PLUGIN_CMD_TTL = 5 * 60 * 1000
export const _pluginCmdCache = new MemoryCache<string, PluginCommandsResult>({ ttlMs: PLUGIN_CMD_TTL, maxEntries: 64 })

export interface ClaudeLoadedCommands {
  commands: AgentSlashCommand[]
  skills: { name: string; source: string; path?: string }[]
}

async function listClaudeSkillCommands(skillsPath: string): Promise<PluginCommand[]> {
  const names = await readdir(skillsPath).catch(() => [])
  const skills = await Promise.all(names.filter((name) => !name.includes('.')).map(async (name): Promise<PluginCommand | null> => {
    const path = join(skillsPath, name, 'SKILL.md')
    const isSkill = (await stat(path).catch(() => null))?.isFile()
    return isSkill ? { name, description: '', kind: 'skill', path } : null
  }))
  return skills.filter((skill) => skill !== null)
}

export async function listSkillFolders(workingDirectory: string, configDir: string): Promise<PluginCommandsResult> {
  const [global, project] = await Promise.all([
    listClaudeSkillCommands(join(configDir, 'skills')),
    listClaudeSkillCommands(join(workingDirectory, '.claude', 'skills')),
  ])
  return { global, project }
}

/** Claude decides which skills and plugins are on. The folders only add the paths it leaves out, for skills the model may not start itself. */
export function loadedPluginCommands(loaded: ClaudeLoadedCommands, folders: PluginCommandsResult): PluginCommandsResult {
  const commands = new Map(loaded.commands.map((command) => [command.name, command]))
  const result: PluginCommandsResult = { global: [], project: [] }
  const add = (scope: 'global' | 'project', name: string, path: string): void => {
    const command = commands.get(name)
    if (!command) return
    commands.delete(name)
    result[scope].push({ name, description: command.description, argumentHint: command.argumentHint, kind: 'skill', path })
  }
  for (const { name, source, path } of loaded.skills) {
    if (path && /[\\/]SKILL\.md$/i.test(path)) add(source === 'projectSettings' ? 'project' : 'global', name, path)
  }
  for (const scope of ['global', 'project'] as const) {
    for (const { name, path } of folders[scope]) if (path) add(scope, name, path)
  }
  return { ...result, builtin: [...commands.values()] }
}
