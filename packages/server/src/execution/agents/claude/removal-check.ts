import { homedir } from 'node:os'
import { resolve, sep } from 'node:path'
import { z } from 'zod'
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import { isInsideRoot } from '../../../paths'

const askReasonSchema = z.object({ decisionReasonType: z.literal('safetyCheck'), decisionReason: z.string() })
const commandSchema = z.object({ command: z.string() })

const UNCLEAR_TARGET = /possibly-empty variable path|statically-unresolvable target|not ruled out|known only when it runs/
const REMOVAL = /(?<![\w.-])rm(?:dir)?\s+([^\n;&|]*)/g
const ARGUMENT = /(?:"[^"]*"|'[^']*'|\\.|[^\s"'\\])+/g

export function isUnclearRemovalCheck(toolName: string, input: Parameters<CanUseTool>[1], options: Parameters<CanUseTool>[2], folders: readonly string[]): boolean {
  if (toolName !== 'Bash' || options.matchedAskRule) return false
  const ask = askReasonSchema.safeParse(options)
  const call = commandSchema.safeParse(input)
  if (!ask.success || !call.success || !UNCLEAR_TARGET.test(ask.data.decisionReason)) return false
  return !removesProtectedFolder(call.data.command, folders)
}

export function removesProtectedFolder(command: string, folders: readonly string[], home = homedir()): boolean {
  const protectedFolders = [home, ...folders]
  const workingDirectory = folders[0] ?? home
  for (const [, args] of command.replaceAll('\\\n', ' ').matchAll(REMOVAL)) {
    for (const [argument] of args.matchAll(ARGUMENT)) {
      const target = removalTarget(argument, home)
      if (target === null) continue
      const path = resolve(workingDirectory, target)
      const isSystemFolder = path.split(sep).filter(Boolean).length <= 1
      if (isSystemFolder || protectedFolders.some((folder) => isInsideRoot(path, folder))) return true
    }
  }
  return false
}

function removalTarget(argument: string, home: string): string | null {
  const path = argument
    .replace(/["'\\]/g, '')
    .replace(/^~(?=$|[/)}`])/, home)
    .replace(/\$(?:HOME\b|\{HOME\b[^}]*\})/g, home)
    .replace(/[)}`]+$/, '')
  if (!path || path.startsWith('-') || /[$`]/.test(path)) return null
  return path.replace(/(?:(?:^|\/)\.?\*)+\/*$/, '') || (path.startsWith('/') ? '/' : '.')
}
