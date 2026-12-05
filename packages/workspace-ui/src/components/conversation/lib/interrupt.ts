import type { PermissionOption, PermissionRequest, Session } from '@solus/contracts/types'
import { z } from 'zod'
import { toolCallCode, type ToolCallCode } from '@solus/client-core/tool-call-code'
import { checkoutGit, checkoutPlace } from '../../../contexts/workspace/run-location'
import { hostPathBaseName, relativeHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'

const permissionCommandSchema = z.object({ command: z.string().optional() })
const permissionCwdSchema = z.object({ cwd: z.string().optional() })

export type InterruptKicker = {
  label: string
  title: string
  chip: string
  tone: 'warning' | 'destructive'
}

const COMMAND_START = String.raw`(?<![\w.-])`
const STATEMENT_REST = String.raw`[^\n;&|]*`

function commandRule(body: string): RegExp {
  return new RegExp(COMMAND_START + body + STATEMENT_REST)
}

const DESTRUCTIVE_COMMANDS: { pattern: RegExp; reason: string }[] = [
  {
    pattern: commandRule(String.raw`(?<!\bgit\s+)rm(?:\s+-\S*)*?\s+(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)(?=\s|$)`),
    reason: 'deletes a folder and everything in it',
  },
  {
    pattern: commandRule(String.raw`git\s+push\b[^\n;&|]*?\s(?:-f|--force)(?=\s|$)`),
    reason: 'rewrites history on the remote',
  },
  { pattern: commandRule(String.raw`dd\s[^\n;&|]*\bof=`), reason: 'writes raw bytes to a file or disk' },
  { pattern: commandRule(String.raw`mkfs\b`), reason: 'formats a disk' },
  { pattern: commandRule(String.raw`shutdown\b`), reason: 'shuts down the machine' },
  { pattern: commandRule(String.raw`killall\b`), reason: 'stops every process with that name' },
]

const MATCH_MAX_LENGTH = 80

function commandOf(permission: PermissionRequest): string {
  const input = permissionCommandSchema.safeParse(permission.toolInput)
  return input.success ? (input.data.command ?? '') : ''
}

export function destructiveStatement(command: string): { statement: string; reason: string } | null {
  for (const { pattern, reason } of DESTRUCTIVE_COMMANDS) {
    const match = pattern.exec(command)
    if (!match) continue
    const statement = match[0].trim()
    return {
      statement: statement.length > MATCH_MAX_LENGTH ? `${statement.slice(0, MATCH_MAX_LENGTH - 1)}…` : statement,
      reason,
    }
  }
  return null
}

export function permissionKicker(permission: PermissionRequest): InterruptKicker {
  const command = permissionCommand(permission)
  if (command && destructiveStatement(command.code)) {
    return {
      label: 'Destructive',
      title: 'Run a destructive command',
      chip: 'Destructive',
      tone: 'destructive',
    }
  }
  const tool = permission.toolTitle
  const title =
    tool === 'Bash' || tool === 'exec_command'
      ? 'Run a shell command'
      : tool === 'Edit' || tool === 'Write'
        ? 'Write to the worktree'
        : tool === 'WebFetch' || tool === 'WebSearch'
          ? 'Reach the network'
          : `Use ${tool}`
  return { label: 'Permission', title, chip: 'Not in allowlist', tone: 'warning' }
}

export function othersTurnTitle(title: string, othersTurn: string | null): string {
  if (!othersTurn) return title
  return `${othersTurn} asks to ${title.charAt(0).toLowerCase()}${title.slice(1)}`
}

export function permissionCommand(permission: PermissionRequest): ToolCallCode | null {
  return commandOf(permission) ? toolCallCode('Bash', JSON.stringify(permission.toolInput)) : null
}

export function permissionCwd(
  permission: PermissionRequest,
  session: Session | undefined,
): string {
  const parsed = permissionCwdSchema.safeParse(permission.toolInput)
  if (parsed.success && parsed.data.cwd) return parsed.data.cwd
  return checkoutGit(session?.run)?.worktreePath || checkoutPlace(session?.run)?.path || ''
}

export function permissionFileLabel(path: string, cwd: string): string {
  if (!cwd) return path
  return relativeHostPath(cwd, path) || path
}

export interface SplitPathTail {
  head: string
  tail: string
}

export function splitPathTail(path: string): SplitPathTail {
  const trimmed = trimTrailingSeparators(path)
  const tail = hostPathBaseName(trimmed)
  if (!tail || tail === trimmed) return { head: '', tail: trimmed }
  return { head: trimmed.slice(0, trimmed.length - tail.length), tail }
}


export function formatWaiting(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export function inlineCodeParts(text: string): { text: string; code: boolean }[] {
  return text
    .split(/`([^`]+)`/g)
    .map((part, i) => ({ text: part, code: i % 2 === 1 }))
    .filter((part) => part.text !== '')
}

const RECOMMENDED_RE = /[\s·—-]*\(recommended\)\s*$/i

export interface OptionLabelParts {
  text: string
  note: string
}

export function optionLabelParts(label: string): OptionLabelParts {
  const match = RECOMMENDED_RE.exec(label)
  if (!match) return { text: label, note: '' }
  return { text: label.slice(0, match.index).trim(), note: 'recommended' }
}

export function permissionScope(optionId: string, toolTitle: string, agentName: string): string {
  switch (optionId) {
    case 'allow':
    case 'accept':
      return `This call only. ${agentName} asks again next time.`
    case 'allow-session':
    case 'acceptForSession':
      return `Every ${toolTitle} call in this session, until the session ends.`
    case 'acceptWithExecpolicyAmendment':
      return 'Commands that match this one, in this and later sessions.'
    case 'deny':
    case 'decline':
      return `Nothing runs. ${agentName} continues without it.`
    default:
      return ''
  }
}

export interface PermissionFooterOrder {
  escape: PermissionOption | null
  middle: PermissionOption[]
  affirmative: PermissionOption | null
}

export function permissionFooterOrder(options: PermissionOption[]): PermissionFooterOrder {
  const isDeny = (o: PermissionOption) =>
    o.kind === 'deny' || /\b(deny|no|reject|cancel)\b/i.test(o.label)
  const isBroadening = (o: PermissionOption) => /\b(always|all|session)\b/i.test(o.label)

  const escape = options.find(isDeny) ?? null
  const remaining = options.filter((o) => o !== escape)
  const affirmative = remaining.find((o) => !isBroadening(o)) ?? remaining[remaining.length - 1] ?? null
  const middle = remaining.filter((o) => o !== affirmative)
  return { escape, middle, affirmative }
}
