import { isAbsoluteHostPath } from '@solus/contracts/host-path'
import type { FilePreviewResult, IpcContext, PluginCommandsResult } from '@solus/contracts/types'
import type { HostApi } from './host-api'

export interface ComposerSkill {
  name: string
  description: string
  path: string
}

export function skillTextTrigger(text: string): number | null {
  const match = /(?:^|\s)(:(?:[\p{L}\p{N}_-][\p{L}\p{N}_.-]*(?::[\p{L}\p{N}_.-]+)*)?)$/u.exec(text)
  return match ? text.length - match[1]!.length : null
}

export function composerSkills(commands: PluginCommandsResult): ComposerSkill[] {
  const skills = new Map<string, ComposerSkill>()
  for (const { name, description, kind, path } of [...commands.project, ...commands.global]) {
    if (kind !== 'skill' || !name || !path || skills.has(name)) continue
    if (!isAbsoluteHostPath(path) && !path.startsWith('~/')) continue
    if (!/[\\/]SKILL\.md$/i.test(path)) continue
    skills.set(name, { name, description, path })
  }
  return [...skills.values()]
}

export async function readSkillText(
  api: Pick<HostApi, 'readProjectFile'>,
  context: IpcContext,
  skill: ComposerSkill,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const file = await Promise.race([
      api.readProjectFile(context, { path: skill.path }),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 15_000) }),
    ])
    return file && skillInstructions(file)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function skillInstructions(file: FilePreviewResult): string | null {
  if (!file.ok || file.kind !== 'text' || file.truncated || file.page) return null
  const text = file.contents.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const body = text.replace(/^---[ \t]*\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/, '').trim()
  return body ? body + '\n' : null
}
