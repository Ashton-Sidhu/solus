import { readFile } from 'fs/promises'
import { join } from 'path'
import { z } from 'zod'

export function claudeToolSearchOverride(value: string | undefined): 'true' | undefined {
  if (value === undefined) return undefined
  if (value === 'auto') return 'true'
  if (!value.startsWith('auto:')) return undefined
  const percent = parseClaudeInteger(value.slice('auto:'.length))
  if (Number.isNaN(percent)) return 'true'
  const clamped = Math.min(100, Math.max(0, percent))
  return clamped > 0 && clamped < 100 ? 'true' : undefined
}


const SCIENTIFIC_INTEGER = /^[+-]?(\d+(\.\d*)?|\.\d+)[eE][+-]?\d+$/
const GROUPED_INTEGER = /^[+-]?\d{1,3}([_,   ])\d{3}(?:\1\d{3})*$/
function parseClaudeInteger(text: string): number {
  const value = text.trim()
  if (value.length <= 32 && SCIENTIFIC_INTEGER.test(value)) {
    const number = Number(value)
    return Number.isInteger(number) ? number : Number.NaN
  }
  if (value.length <= 32 && GROUPED_INTEGER.test(value)) {
    return Number.parseInt(value.replace(/[_,   ]/g, ''), 10)
  }
  return Number.parseInt(value, 10)
}

const toolSearchSettingsSchema = z.object({ env: z.object({ ENABLE_TOOL_SEARCH: z.string() }) })

async function readToolSearchSetting(settingsFile: string): Promise<string | undefined> {
  try {
    const parsed = toolSearchSettingsSchema.safeParse(JSON.parse(await readFile(settingsFile, 'utf8')))
    return parsed.success ? parsed.data.env.ENABLE_TOOL_SEARCH : undefined
  } catch {
    return undefined
  }
}

export async function resolveClaudeToolSearchOverride(
  cwd: string,
  configDir: string,
  launchEnv: NodeJS.ProcessEnv | undefined,
): Promise<'true' | undefined> {
  for (const settingsFile of [join(cwd, '.claude', 'settings.json'), join(configDir, 'settings.json')]) {
    const value = await readToolSearchSetting(settingsFile)
    if (value !== undefined) return claudeToolSearchOverride(value)
  }
  return claudeToolSearchOverride(launchEnv?.ENABLE_TOOL_SEARCH)
}
