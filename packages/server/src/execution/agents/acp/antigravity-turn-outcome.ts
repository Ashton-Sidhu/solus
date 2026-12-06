/**
 * How an Antigravity turn really ended (docs/plans/antigravity-provider.md §5.6).
 * agy reports an upstream API failure (a 502, a quota) as a chat message and
 * `end_turn`. Its session log ends that turn with an error step, so Solus reads
 * the steps that the turn added, read-only, from the session's own database.
 *
 * The rules port T3 Code (`pingdotgg/t3code` commit b8ef0600,
 * `apps/server/src/provider/acp/AntigravityTurnOutcome.ts` and `AntigravityProfilePaths.ts`):
 *
 *   MIT License. Copyright (c) 2026 T3 Tools Inc.
 *   Permission is hereby granted, free of charge, to any person obtaining a copy
 *   of this software and associated documentation files (the "Software"), to deal
 *   in the Software without restriction, including without limitation the rights
 *   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 *   copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions: The above copyright
 *   notice and this permission notice shall be included in all copies or
 *   substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
 *   WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
 */
import { lstatSync, realpathSync, type Stats } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { createLogger } from '../../../logger'
import type { AcpTurnFailure, AcpTurnOutcomeCheck } from './acp-agent'
import type { AcpStopReason } from './acp-protocol'
import { ANTIGRAVITY_APP_DATA_DIR } from './antigravity-auth'

const log = createLogger('AntigravityTurnOutcome', 'antigravity-turn-outcome.ts')

const ERROR_STEP_TYPE = 17
const PLANNER_RESPONSE_STEP_TYPE = 15
const DONE_STEP_STATUS = 3
const MAX_ERROR_PAYLOAD_BYTES = 16_384

const API_ERROR = /Error (\d{3}), Message: ((?:(?!, Status: |Error \d{3}, Message: ).)+), Status: ([A-Z_]+|\d{3}[^,\n]*)/s
const STATUS_ERROR = /(?<![A-Z_])([A-Z_]+) \(code (\d{3})\): (\P{Cc}+)/u
const ERROR_JSON_START = /\{\s*"error"\s*:/g
const QUOTA_EXHAUSTED = /\breason"?\s*:\s*"?QUOTA_EXHAUSTED\b/

const INVALID_THINKING_SIGNATURE = /\bmessages\.\d+\.content\.\d+(?:\.thinking\.signature: Field required|: Invalid `signature` in `thinking` block)/
const RESET_TIMESTAMP = /\bquotaResetTimeStamp"?\s*:\s*"?([^\s\]",}]+)/
const RESET_DELAY = /\bquotaResetDelay"?\s*:\s*"?((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\]",}])/
const RETRY_DELAY = /\bretryDelay"?\s*:\s*"?((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?=[\s\]",}])/
const RESETS_IN = /\bResets in ((?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|h|m|s))+)(?!\w|\.\d)/
const GO_DURATION_PART = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|h|m|s)/g
const GO_DURATION_UNIT_MS = new Map([['ns', 1e-6], ['us', 1e-3], ['µs', 1e-3], ['μs', 1e-3], ['ms', 1], ['s', 1_000], ['m', 60_000], ['h', 3_600_000]])
const SESSION_ID = /^[\w-]+$/
const CONVERSATIONS = [ANTIGRAVITY_APP_DATA_DIR, 'conversations'] as const
const QUOTA_MESSAGE = 'You have reached your Google Antigravity quota for this period.'
const CONTINUE_PROMPT = 'continue'

const verificationErrorSchema = z.object({
  error: z.object({ code: z.literal(403), status: z.literal('PERMISSION_DENIED'), details: z.array(z.json()) }),
})
const verificationBodySchema = z.string().transform((text, context) => {
  try {
    return z.json().parse(JSON.parse(text))
  } catch {
    context.addIssue({ code: 'custom', message: 'The body is not JSON.' })
    return z.NEVER
  }
}).pipe(verificationErrorSchema)
const verificationInfoSchema = z.object({
  '@type': z.literal('type.googleapis.com/google.rpc.ErrorInfo'),
  domain: z.literal('cloudcode-pa.googleapis.com'),
  reason: z.literal('VALIDATION_REQUIRED'),
  metadata: z.object({ validation_url: z.json().optional() }).nullish(),
})
const lastIndexSchema = z.object({ idx: z.number().nullable() })
const stepSchema = z.object({ type: z.number(), status: z.number().nullable(), payload: z.instanceof(Uint8Array).nullable() })

interface LastStep {
  type: number
  status: number | null
  payload: Uint8Array | null
  reachedModel: boolean
}

export function managedPath(root: string, segments: readonly string[], kind: 'file' | 'directory'): { path: string; info: Stats } | null {
  let current = root
  let info: Stats | null = null
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment)
    info = lstatOrNull(current)
    const expectFile = kind === 'file' && index === segments.length - 1
    if (!info || info.isSymbolicLink() || (expectFile ? !info.isFile() : !info.isDirectory())) return null
  }
  return info && realpathOrNull(current) === current ? { path: current, info } : null
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

function readSteps<Result>(file: string, read: (database: DatabaseSync) => Result): Result | undefined {
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    database.exec('PRAGMA busy_timeout = 100')
    const hasSteps = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'steps'").get()
    return hasSteps ? read(database) : undefined
  } finally {
    database.close()
  }
}

function lastStepIndex(database: DatabaseSync): number {
  return lastIndexSchema.safeParse(database.prepare('SELECT max(idx) AS idx FROM steps').get()).data?.idx ?? -1
}

function lastStepAfter(index: number, turnStartIndex: number) {
  return (database: DatabaseSync): LastStep | undefined => {
    const hasStatus = !!database.prepare("SELECT 1 FROM pragma_table_info('steps') WHERE name = 'status'").get()
    const row = stepSchema.safeParse(database
      .prepare(`SELECT step_type AS type, ${hasStatus ? 'status' : 'NULL'} AS status, substr(step_payload, 1, ?) AS payload FROM steps WHERE idx > ? ORDER BY idx DESC LIMIT 1`)
      .get(MAX_ERROR_PAYLOAD_BYTES, index))
    if (!row.success) return undefined
    const reachedModel = !!database.prepare('SELECT 1 FROM steps WHERE idx > ? AND step_type = ? LIMIT 1').get(turnStartIndex, PLANNER_RESPONSE_STEP_TYPE)
    return { ...row.data, reachedModel }
  }
}

function resetsAtFrom(text: string, nowMs: number | null): number | null {
  const timestamp = RESET_TIMESTAMP.exec(text)?.[1]
  const parsed = timestamp === undefined ? Number.NaN : Date.parse(timestamp)
  if (Number.isFinite(parsed)) return Math.floor(parsed / 1000)
  const delay = RESET_DELAY.exec(text)?.[1] ?? RETRY_DELAY.exec(text)?.[1] ?? RESETS_IN.exec(text)?.[1]
  if (delay === undefined || nowMs === null) return null
  let delayMs = 0
  for (const [, amount, unit] of delay.matchAll(GO_DURATION_PART)) delayMs += Number(amount) * (GO_DURATION_UNIT_MS.get(unit!) ?? 0)
  return delayMs > 0 ? Math.floor((nowMs + delayMs) / 1000) : null
}

function apiErrorOf(text: string): readonly [string, string, string, string] | null {
  const api = API_ERROR.exec(text)
  if (api) return [api[0], api[1]!, api[2]!, api[3]!]
  const status = STATUS_ERROR.exec(text)
  return status ? [status[0], status[2]!, status[3]!, status[1]!] : null
}

function balancedJsonObject(text: string, start: number): string | undefined {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return undefined
}

function verificationOf(text: string): { url: string | null } | null {
  for (const match of text.matchAll(ERROR_JSON_START)) {
    const json = balancedJsonObject(text, match.index)
    const response = json === undefined ? null : verificationBodySchema.safeParse(json).data
    for (const detail of response?.error.details ?? []) {
      const info = verificationInfoSchema.safeParse(detail)
      if (info.success) return { url: googleVerificationUrl(z.string().safeParse(info.data.metadata?.validation_url).data) }
    }
  }
  return null
}

function googleVerificationUrl(url: string | undefined): string | null {
  if (!url || url.length > 4096 || /\p{Cc}/u.test(url)) return null
  const parsed = URL.parse(url)
  return parsed?.origin === 'https://accounts.google.com' && !parsed.username && !parsed.password ? url : null
}

const FAILURE_NOTICE = /^\n*⚠ ([^\n]+)\n$/u

export function antigravityFailureNotice(text: string): string | null {
  return FAILURE_NOTICE.exec(text)?.[1]?.trim() || null
}

export function antigravityTurnFailure(stopReason: AcpStopReason, step: LastStep | undefined, nowMs: number | null, canContinue = false): AcpTurnFailure | null {
  const errorText = step?.type === ERROR_STEP_TYPE ? new TextDecoder().decode(step.payload ?? new Uint8Array()) : undefined
  if (errorText === undefined && stopReason !== 'refusal') return null
  const text = errorText ?? ''
  const apiError = apiErrorOf(text)
  if (stopReason === 'refusal' || QUOTA_EXHAUSTED.test(text)) {
    return { message: QUOTA_MESSAGE, code: apiError?.[3] ?? 'QUOTA_EXHAUSTED', usageLimit: { resetsAt: resetsAtFrom(text, nowMs) } }
  }
  if (INVALID_THINKING_SIGNATURE.test(text)) {
    return {
      message: 'Google Antigravity can no longer send the saved conversation of this session to the model. The next message starts a new Antigravity session with the context of this thread.',
      code: 'INVALID_THINKING_SIGNATURE',
      usageLimit: null,
      sessionBroken: true,
    }
  }
  const verification = verificationOf(text)
  if (verification) {
    const where = verification.url ? ` at ${verification.url}` : ''
    return { message: `Verify your Google account${where}, then send the message again.`, code: 'VALIDATION_REQUIRED', usageLimit: null }
  }
  if (!apiError) return { message: 'Google Antigravity stopped this turn because of an error.', code: null, usageLimit: null }
  return apiFailure(apiError, text, nowMs, canContinue && step?.reachedModel === true)
}

function apiFailure([, httpStatus, message, status]: readonly [string, string, string, string], text: string, nowMs: number | null, modelAnswered: boolean): AcpTurnFailure {
  const rateLimited = httpStatus === '429' || status === 'RESOURCE_EXHAUSTED'
  const failure: AcpTurnFailure = { message: message.trim(), code: status, usageLimit: rateLimited ? { resetsAt: resetsAtFrom(text, nowMs) } : null }
  return modelAnswered && httpStatus === '404' ? { ...failure, continueWith: CONTINUE_PROMPT } : failure
}

interface SessionLog {
  root: string
  segments: readonly string[]
}

interface Baseline {
  log: SessionLog
  identity: Pick<Stats, 'dev' | 'ino'> | null
  startIndex: number
  turnStartIndex: number
}

function sessionLogOf(profile: string, threadId: string, retainedStorage: string | undefined): SessionLog | null {
  const root = realpathOrNull(profile)
  if (!root) return null
  const file = `${threadId}.db`
  if (managedPath(root, CONVERSATIONS, 'directory')) return { root, segments: [...CONVERSATIONS, file] }
  if (retainedStorage === undefined) return null
  const home = realpathOrNull(dirname(retainedStorage))
  const retained = [basename(retainedStorage), 'conversations']
  const conversations = home ? managedPath(home, retained, 'directory') : null
  if (!home || !conversations || !managedPath(root, [ANTIGRAVITY_APP_DATA_DIR], 'directory')) return null
  const link = join(root, ...CONVERSATIONS)
  if (!lstatOrNull(link)?.isSymbolicLink() || realpathOrNull(link) !== conversations.path) return null
  return { root: home, segments: [...retained, file] }
}

function baselineOf(log: SessionLog): Pick<Baseline, 'identity' | 'startIndex'> | null {
  const database = managedPath(log.root, log.segments, 'file')
  if (!database) return lstatOrNull(join(log.root, ...log.segments)) ? null : { identity: null, startIndex: -1 }
  try {
    return { identity: database.info, startIndex: readSteps(database.path, lastStepIndex) ?? -1 }
  } catch {
    return null
  }
}

function sessionFile(baseline: Baseline): { path: string; info: Stats } | null {
  const file = managedPath(baseline.log.root, baseline.log.segments, 'file')
  const same = !!file && (!baseline.identity || (file.info.dev === baseline.identity.dev && file.info.ino === baseline.identity.ino))
  return same ? file : null
}

function typedOnlyCheck(): AcpTurnOutcomeCheck {
  const check: AcpTurnOutcomeCheck = Object.assign((stopReason: AcpStopReason) => antigravityTurnFailure(stopReason, undefined, Date.now()), {
    retired: () => null,
    continued: () => check,
  })
  return check
}

function outcomeCheck(baseline: Baseline, threadId: string, canContinue: boolean): AcpTurnOutcomeCheck {
  const lastStep = (): LastStep | undefined => {
    const file = sessionFile(baseline)
    if (!file) return undefined
    try {
      return readSteps(file.path, lastStepAfter(baseline.startIndex, baseline.turnStartIndex))
    } catch {
      log.warn('antigravity_session_log_unreadable', { threadId })
      return undefined
    }
  }
  return Object.assign((stopReason: AcpStopReason) => antigravityTurnFailure(stopReason, lastStep(), Date.now(), canContinue), {
    retired: (): AcpTurnFailure | 'completed' | null => {
      const step = lastStep()
      const failure = antigravityTurnFailure('end_turn', step, null, canContinue)
      if (failure) return failure
      return step?.type === PLANNER_RESPONSE_STEP_TYPE && step.status === DONE_STEP_STATUS ? 'completed' : null
    },
    continued: (): AcpTurnOutcomeCheck => {
      const file = sessionFile(baseline)
      let startIndex: number | undefined
      try {
        startIndex = file ? readSteps(file.path, lastStepIndex) ?? -1 : undefined
      } catch {
        startIndex = undefined
      }
      if (!file || startIndex === undefined) {
        log.warn('antigravity_session_log_unreadable', { threadId })
        return typedOnlyCheck()
      }
      return outcomeCheck({ ...baseline, identity: file.info, startIndex }, threadId, false)
    },
  })
}

export function watchAntigravityTurnOutcome(profile: string, threadId: string, retainedStorage?: string): AcpTurnOutcomeCheck {
  if (!SESSION_ID.test(threadId)) return typedOnlyCheck()
  const sessionLog = sessionLogOf(profile, threadId, retainedStorage)
  const before = sessionLog ? baselineOf(sessionLog) : null
  if (!sessionLog || !before) {
    log.warn('antigravity_session_log_unreadable', { threadId })
    return typedOnlyCheck()
  }
  return outcomeCheck({ log: sessionLog, ...before, turnStartIndex: before.startIndex }, threadId, true)
}
