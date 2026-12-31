import type { ProviderStartupPhase } from '@solus/contracts/provider-startup'
import type { RunOutputJsonSchema } from '@solus/contracts/run-output-schema'
import { RUNNING_SERVER_PROVIDER_ENV, RUNNING_SERVER_SESSION_ENV } from '@solus/contracts/running-servers'
import { readFile } from 'fs/promises'
import { spawn } from 'child_process'
import { homedir } from 'os'
import { join } from 'path'
import type { CanUseTool, ModelInfo, OnElicitation, Options, PermissionMode as SdkPermissionMode, Query, Settings } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeAppCapture, type ClaudeMcpApp } from './claude-mcp-apps'
import { CLAUDE_TURN_SETTING_SOURCES, claudeAutoFallsBack, claudeAutoModeRestriction } from './claude-auto-mode'
import { ClaudeForkedSkills, claudeMessagesWithForkPoll } from './claude-forked-skills'
import { ClaudeTurnNormalizer, isAbortSeamResult } from './claude-event-normalizer'
import { resumeCompactionDialog } from './claude-resume-compaction'
import { TurnInputChannel } from './claude-turn-input'
import { resolveClaudeToolSearchOverride } from './claude-tool-search'
import { shouldEnableClaudeChrome } from './claude-chrome'
import { mcpStartup } from '../../../integrations/mcp-startup'
import { claudeRunSkip } from './claude-cli-skip'
import type { RunCliSkip } from '../../../integrations/cli-skips'
import { createLogger } from '../../../logger'
import { trackAgentProcess } from '../../../host/agent-memory'
import { realPathOf } from '../../../paths'
import { resolveHomePath } from '../../../platform/paths'
import { endTreeAfterExit, endWindowsTreeAfterExit, startOwned } from '../../../platform/process-tree'
import { agentExecutables, findOnPath, getCliPath, launchedProcess, startableCommand, warmCliPath, type ProcessUser } from '../../../cli-env'
import { solusPluginsDir } from '../plugins'
import { claudeUsageFromApi, claudeUsageWithAccount, parseClaudeUsageReport } from './claude-usage'
import { gatewayDiscoveryWaitMs } from './claude-models'
import { toContextBreakdown } from './claude-context-usage'
import type { ClaudeUsageReport } from './claude-usage'
import type { ClaudeLoadedCommands } from './claude-plugin-helpers'
import type { ContextUsage, NormalizedEvent, PermissionMode, ReasoningEffort } from '@solus/contracts/types'
import type { ResultEvent } from '@solus/contracts/claude-types'
import { isScheduleTaskId, ScheduledWakes } from './scheduled-wakes'
import { z } from 'zod'

const log = createLogger('ClaudeAgent', 'claude-agent.ts')
const detailRowSchema = z.object({ name: z.string(), tokens: z.number() })
const contextUsageReportSchema = z.object({
  totalTokens: z.number(),
  maxTokens: z.number().optional(),
  isAutoCompactEnabled: z.boolean().optional(),
  autoCompactThreshold: z.number().optional(),
  categories: z.array(z.object({
    name: z.string(),
    tokens: z.number(),
    isDeferred: z.boolean().optional(),
  })).optional(),
  systemPromptSections: z.array(detailRowSchema).optional(),
  systemTools: z.array(detailRowSchema).optional(),
  mcpTools: z.array(detailRowSchema.extend({ serverName: z.string().optional() })).optional(),
  memoryFiles: z.array(z.object({
    path: z.string(),
    tokens: z.number(),
    type: z.string().optional(),
  })).optional(),
  agents: z.array(z.object({
    agentType: z.string(),
    tokens: z.number(),
    source: z.string().optional(),
  })).optional(),
  skills: z.object({
    skillFrontmatter: z.array(detailRowSchema.extend({ source: z.string().optional() })).optional(),
  }).optional(),
})
const streamingTextEventSchema = z.object({
  type: z.literal('stream_event'),
  event: z.object({ type: z.literal('content_block_delta') }),
})
const thinkingTokensEventSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('thinking_tokens'),
})
const requestingStatusSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('status'),
  status: z.literal('requesting'),
})
const initMessageSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  session_id: z.string(),
  permissionMode: z.string().optional(),
})

async function readContextUsage(
  cquery: { getContextUsage(): Promise<any> },
): Promise<ContextUsage | null> {
  try {
    const parsed = contextUsageReportSchema.safeParse(await cquery.getContextUsage())
    if (!parsed.success) return null
    const report = parsed.data
    return {
      usedTokens: report.totalTokens,
      windowTokens: report.maxTokens,
      compactAtTokens: report.isAutoCompactEnabled && report.autoCompactThreshold !== undefined
        ? report.autoCompactThreshold
        : undefined,
      ...toContextBreakdown(report),
    }
  } catch (e) {
    log.warn('context_usage_read_failed', { error: e instanceof Error ? e.message : String(e) })
    return null
  }
}

function logRawClaudeEvent<T>(sessionId: string | null, msg: T): void {
  if (isNormalStreamingTextEvent(msg) || thinkingTokensEventSchema.safeParse(msg).success) return

  log.debug('raw_provider_event', {
    provider: 'claude-code',
    sessionId,
    event: msg,
  })
}

function isNormalStreamingTextEvent<T>(msg: T): boolean {
  return streamingTextEventSchema.safeParse(msg).success
}

export const UI_TO_SDK_PERMISSION_MODE = {
  supervised: 'default',
  'accept-edits': 'acceptEdits',
  auto: 'auto',
  'full-access': 'bypassPermissions',
  plan: 'plan',
} satisfies Record<PermissionMode, SdkPermissionMode>








const BLOCKED_TOOLS = [
  'RemoteTrigger',
  'Skill(schedule)',
  'mcp__claude_ai_Solus',
]


export async function resolveClaudeExecutable(): Promise<string> {
  const path = await warmCliPath()
  let executable = findOnPath('claude', path)
  if (executable && process.platform === 'win32') {
    const command = startableCommand('claude', { PATH: path })
    executable = command.args[0] ?? (/\.(exe|com)$/i.test(command.file) ? command.file : null)
  }
  if (!executable) {
    throw new Error('Claude Code was not found on this host. Install it through Solus setup, then try again.')
  }
  return executable
}

export interface ClaudeSeat {
  home: string
  binaryPath?: string
  idleCompaction?: 'onReturn' | 'off'
  autoCompactWindow?: number
  autoMemoryOff?: boolean
  backgroundCompactionOff?: boolean
  launchArgs?: string[]
  environmentOverrides?: NodeJS.ProcessEnv
  isHostLogin?: boolean
  envToken?: string
  env?: NodeJS.ProcessEnv
  user?: ProcessUser
}

async function seatExecutable(seat: ClaudeSeat | undefined): Promise<string> {
  const configured = seat?.binaryPath
  return configured && (configured !== 'claude' || seat.user) ? configured : resolveClaudeExecutable()
}

export function claudeEnv(seat?: ClaudeSeat): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(seat?.env ?? process.env), CLAUDE_CODE_ENABLE_TASKS: '0', CLAUDE_CODE_ENTRYPOINT: 'solus' }
  if (!seat?.env && process.platform !== 'win32') env.PATH = getCliPath()
  const configuredBinary = seat?.binaryPath
  const binary = configuredBinary && configuredBinary !== 'claude' ? configuredBinary
    : seat?.user ? null : findOnPath('claude', env.PATH ?? '')
  if (binary && agentExecutables.claude.owns(binary)) env.DISABLE_AUTOUPDATER = '1'
  if (!seat) return env
  if (!seat.isHostLogin) {
    delete env.ANTHROPIC_API_KEY
    delete env.CLAUDE_CODE_OAUTH_TOKEN
    if (!seat.user) env.CLAUDE_CONFIG_DIR = seat.home
  }
  if (seat.envToken) env.CLAUDE_CODE_OAUTH_TOKEN = seat.envToken
  return { ...env, ...seat.environmentOverrides }
}

export function claudeRunEnv(seat: ClaudeSeat | undefined, environment: Readonly<Record<string, string>> | undefined, solusSessionId: string | undefined): NodeJS.ProcessEnv {
  return { ...claudeEnv(seat), ...environment, ...seat?.environmentOverrides, [RUNNING_SERVER_SESSION_ENV]: solusSessionId ?? '', [RUNNING_SERVER_PROVIDER_ENV]: 'claude-code' }
}

export function claudeConfigDir(seat?: ClaudeSeat): string {
  const env = claudeEnv(seat)
  return env.CLAUDE_CONFIG_DIR?.trim() || join(env.HOME ?? homedir(), '.claude')
}

export function claudeLaunch(seat?: ClaudeSeat, stopSignal?: AbortSignal, session?: Pick<ClaudeRunOptions, 'persistSession' | 'solusSessionId'>): Pick<Options, 'env' | 'spawnClaudeCodeProcess'> {
  const launch: Pick<Options, 'env' | 'spawnClaudeCodeProcess'> = { env: claudeEnv(seat) }
  const user = seat?.user
  const isWindows = process.platform === 'win32'
  const ownsGroup = !!stopSignal && !isWindows
  if (user || stopSignal || seat?.launchArgs?.length) {
    launch.spawnClaudeCodeProcess = (options) => {
      const run = launchedProcess({ env: options.env, user }, options.command, [...options.args, ...(seat?.launchArgs ?? [])])
      const child = startOwned(() => spawn(run.file, run.args, { cwd: resolveHomePath(options.cwd ?? homedir()), env: run.env, signal: options.signal, stdio: ['pipe', 'pipe', 'pipe'], detached: ownsGroup, windowsHide: true }))
      trackAgentProcess(child, 'claude-code', session?.persistSession === false ? undefined : session?.solusSessionId)
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        const text = chunk.trim()
        if (text) log.warn('claude_cli_stderr', { uid: user?.uid, text })
      })
      if (isWindows && stopSignal) {
        // Only on Stop: after a normal reply, what the agent started can be what the user asked for.
        const endTree = () => { void endWindowsTreeAfterExit(child) }
        if (stopSignal.aborted) endTree()
        else stopSignal.addEventListener('abort', endTree, { once: true })
      }
      if (ownsGroup && stopSignal) {
        let ending = false
        const endTree = () => {
          if (ending) return
          ending = true
          endTreeAfterExit(child)
        }
        if (stopSignal.aborted) endTree()
        else stopSignal.addEventListener('abort', endTree, { once: true })
        child.stdin.end = new Proxy(child.stdin.end, {
          apply(end, stdin, args: Parameters<typeof child.stdin.end>) {
            endTree()
            return end.apply(stdin, args)
          },
        })
      }
      return child
    }
  }
  return launch
}

export interface ClaudeRunOptions {
  prompt: string | TurnInputChannel
  cwd: string
  sessionId?: string | null
  solusSessionId?: string
  model?: string | null
  reasoningEffort?: ReasoningEffort
  disableReasoning?: boolean
  fastMode?: boolean
  permissionMode: PermissionMode
  additionalDirectories?: string[]
  allowedTools?: string[]
  mcpAppTools?: ReadonlySet<string>
  defaultToClaudeChrome?: boolean
  mcpServers?: Options['mcpServers']
  systemPromptAppend?: string
  maxTurns?: number
  maxBudgetUsd?: number
  bare?: { webAccess: boolean }
  canUseTool?: CanUseTool
  onElicitation?: OnElicitation
  persistSession?: boolean
  abortController?: AbortController
  reportStartupPhase?: (phase: ProviderStartupPhase) => void
  onTurnComplete?: (facts: { partial: boolean; userMessagePreview: string }) => Promise<string[] | null>
  forkSession?: boolean
  resumeSessionAt?: string
  seat?: ClaudeSeat
  environment?: Readonly<Record<string, string>>
  outputSchema?: RunOutputJsonSchema
  onMcpApp?: (app: ClaudeMcpApp) => Promise<void>
  startupOwner?: string
  cliSkip?: RunCliSkip
}

export interface ClaudeRunResult {
  sessionId: string | null
  toolCallCount: number
  permissionDenials: Array<{ tool_name: string; tool_use_id: string }>
  executedModel?: string
  exitCode: 0 | null
  signal: 'SIGINT' | null
}

export interface ClaudeRunExecution {
  events: AsyncIterable<NormalizedEvent>
  result: Promise<ClaudeRunResult>
  stopTask(taskId: string): Promise<boolean>
}

const autoAllow: CanUseTool = async (_toolName, input) => ({ behavior: 'allow', updatedInput: input })



async function usageIdentity(usageQuery: Query) {
  try {
    return await usageQuery.accountInfo()
  } catch {
    return undefined
  }
}

function usageQueryOptions(executable: string, seat: ClaudeSeat | undefined, abortController: AbortController): Options {
  return {
    cwd: resolveHomePath(homedir()),
    settingSources: [],
    abortController,
    pathToClaudeCodeExecutable: executable,
    extraArgs: { 'no-session-persistence': null },
    ...claudeLaunch(seat),
  }
}

const settingsEnvSchema = z.object({
  env: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
})

async function userSettingsEnv(): Promise<Record<string, string | number | boolean>> {
  try {
    const settings = JSON.parse(await readFile(join(claudeConfigDir(), 'settings.json'), 'utf8'))
    return settingsEnvSchema.safeParse(settings).data?.env ?? {}
  } catch {
    return {}
  }
}

async function restoreFullAccess(query: Query, sessionId: string, args: readonly string[]): Promise<boolean> {
  if (args.some(arg => arg === '--permission-mode' || arg.startsWith('--permission-mode='))) return false
  try {
    await query.setPermissionMode('bypassPermissions')
    return true
  } catch {
    log.warn('claude_resume_permission_restore_failed', { sessionId })
    return false
  }
}

export class ClaudeAgent {
  run(opts: ClaudeRunOptions): ClaudeRunExecution {
    const abortController = opts.abortController ?? new AbortController()
    const sdkPermissionMode = UI_TO_SDK_PERMISSION_MODE[opts.permissionMode]

    const systemPrompt: Options['systemPrompt'] = {
      type: 'preset',
      preset: 'claude_code',
    }
    if (opts.systemPromptAppend) systemPrompt.append = opts.systemPromptAppend
    const bareTools = opts.bare?.webAccess ? ['WebFetch'] : []
    const cwd = resolveHomePath(opts.cwd)
    const schedules = new ScheduledWakes()

    const claudeOptions: Options = {
      allowedTools: opts.bare ? [...bareTools, ...(opts.allowedTools ?? [])] : ['TodoWrite', ...(opts.allowedTools ?? [])],
      disallowedTools: [...BLOCKED_TOOLS],
      cwd,
      systemPrompt,
      plugins: opts.bare ? [] : [{type: 'local', path: solusPluginsDir()}],
      maxTurns: opts.maxTurns,
      maxBudgetUsd: opts.maxBudgetUsd,
      additionalDirectories: opts.additionalDirectories,
      model: opts.model ?? undefined,
      abortController,
      includePartialMessages: true,
      settingSources: opts.bare ? [] : CLAUDE_TURN_SETTING_SOURCES,
      strictMcpConfig: !!opts.bare || !!opts.cliSkip?.all,
      canUseTool: opts.canUseTool ?? autoAllow,
      permissionMode: sdkPermissionMode,
      allowDangerouslySkipPermissions: sdkPermissionMode === 'bypassPermissions',
      fastMode: opts.fastMode ?? false,
      persistSession: opts.persistSession ?? true,
      extraArgs: { 'replay-user-messages': null },
      hooks: {
        Stop: [{
          hooks: [async (hookInput) => {
            if (hookInput.hook_event_name === 'Stop') schedules.report(hookInput.session_crons)
            return {}
          }],
        }],
        UserPromptSubmit: [{
          hooks: [async (hookInput) => {
            if (hookInput.hook_event_name !== 'UserPromptSubmit' || !schedules.blocksWake(hookInput)) return {}
            return { decision: 'block', hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true } }
          }],
        }],
      },
      ...claudeLaunch(opts.seat, abortController.signal, opts),
      env: claudeRunEnv(opts.seat, opts.environment, opts.solusSessionId),
    }
    if (opts.seat?.idleCompaction) {
      claudeOptions.supportedDialogKinds = ['resume_return']
      claudeOptions.onUserDialog = resumeCompactionDialog(opts.seat.idleCompaction, opts.canUseTool)
    }
    if (opts.mcpServers) claudeOptions.mcpServers = opts.mcpServers
    if (opts.onElicitation) claudeOptions.onElicitation = opts.onElicitation
    if (opts.bare) claudeOptions.tools = bareTools
    if (opts.outputSchema) claudeOptions.outputFormat = { type: 'json_schema', schema: opts.outputSchema }
    let flagSettings: Settings = { precomputeCompactionEnabled: !opts.seat?.backgroundCompactionOff }
    if (!opts.disableReasoning) {
      claudeOptions.effort = opts.reasoningEffort ?? 'high'
      claudeOptions.thinking = { type: 'adaptive', display: 'summarized' }
      claudeOptions.extraArgs = { ...claudeOptions.extraArgs, 'thinking-display': 'summarized' }
      flagSettings = { ...flagSettings, showThinkingSummaries: true }
    }

    if (opts.seat?.autoCompactWindow) flagSettings = { ...flagSettings, autoCompactWindow: opts.seat.autoCompactWindow }
    if (opts.seat?.autoMemoryOff) flagSettings = { ...flagSettings, autoMemoryEnabled: false }
    const cliSkip = claudeRunSkip(opts)
    const servers = !opts.bare && opts.startupOwner ? mcpStartup.run(opts.startupOwner, 'claude-code', cwd) : null
    for (const serverName of servers?.disabled() ?? []) cliSkip.denied.push({ serverName })
    if (cliSkip.denied.length) flagSettings = { ...flagSettings, deniedMcpServers: cliSkip.denied }

    if (opts.sessionId) {
      claudeOptions.resume = opts.sessionId
      if (opts.resumeSessionAt) claudeOptions.resumeSessionAt = opts.resumeSessionAt
      if (opts.forkSession) {
        claudeOptions.forkSession = true
      }
    }

    const state = {
      sessionId: opts.sessionId ?? null,
    }
    const normalizer = new ClaudeTurnNormalizer(opts.mcpAppTools)

    let resolveResult!: (v: ClaudeRunResult) => void
    let rejectResult!: (e: Error) => void
    const result = new Promise<ClaudeRunResult>((res, rej) => {
      resolveResult = res
      rejectResult = rej
    })

    const input = opts.prompt instanceof TurnInputChannel ? opts.prompt : null
    const userMessagePreview = (input?.previewText ?? String(opts.prompt)).slice(0, 200)
    let activeQuery: Query | null = null
    const promptInput = opts.prompt instanceof TurnInputChannel ? opts.prompt.stream((toolUseId) => {
      void activeQuery?.backgroundTasks(toolUseId).catch((error) => {
        log.warn('claude_background_agent_failed', { sessionId: state.sessionId, toolUseId, error: String(error) })
      })
    }) : opts.prompt
    const stoppedTasks = new Set<string>()
    let sawResult = false
    const backgroundTasks = new Set<string>()
    let agentIdle = false

    const configDirectory = claudeConfigDir(opts.seat)
    const forks = new ClaudeForkedSkills(join(configDirectory, 'projects'), cwd, abortController.signal, opts.persistSession !== false, opts.seat?.user)
    const events = (async function* (): AsyncGenerator<NormalizedEvent> {
      try {
        const executable = await seatExecutable(opts.seat)
        const env = claudeOptions.env
        const [toolSearch, enableChrome] = await Promise.all([
          opts.bare ? undefined : resolveClaudeToolSearchOverride(cwd, configDirectory, env),
          opts.defaultToClaudeChrome && !opts.seat?.user && env
            && shouldEnableClaudeChrome(cwd, env, opts.seat?.launchArgs ?? []),
        ])
        if (enableChrome && env) env.CLAUDE_CODE_ENABLE_CFC = '1'
        abortController.signal.throwIfAborted()
        if (toolSearch) flagSettings = { ...flagSettings, env: { ENABLE_TOOL_SEARCH: toolSearch } }
        const { query } = await import('@anthropic-ai/claude-agent-sdk')
        const cquery = query({
          prompt: promptInput,
          options: { ...claudeOptions, settings: flagSettings, pathToClaudeCodeExecutable: executable },
        })
        activeQuery = cquery
        cliSkip.report()
        const appCapture = opts.onMcpApp ? new ClaudeAppCapture(cquery, opts.onMcpApp) : null

        let pendingServers: Set<string> | undefined
        const reportServer = (name: string, status: string) => {
          if (name === 'solus') return
          if (status === 'connected') servers?.report(name, 'ready')
          else if (status === 'failed' || status === 'needs-auth') servers?.report(name, status)
        }
        let startup: 'starting' | 'connecting' | 'done' = 'starting'
        let fullAccessResumeId = input && !opts.forkSession && sdkPermissionMode === 'bypassPermissions' ? opts.sessionId : null
        for await (const msg of claudeMessagesWithForkPoll(cquery, forks)) {
          if (!msg) {
            for (const event of await forks.poll(state.sessionId)) yield event
            continue
          }
          if (startup !== 'done' && opts.reportStartupPhase) {
            if (requestingStatusSchema.safeParse(msg).success) {
              if (startup === 'starting') opts.reportStartupPhase('connecting')
              startup = 'connecting'
            } else if (startup === 'connecting') {
              startup = 'done'
              opts.reportStartupPhase('waiting')
            } else if (msg.type === 'assistant' || msg.type === 'stream_event' || msg.type === 'result') {
              startup = 'done'
            }
          }
          const initMessage = initMessageSchema.safeParse(msg)
          if (initMessage.success) {
            state.sessionId = initMessage.data.session_id
            // An interrupted background task can resume in Claude's default mode. Later
            // init events can reflect an intentional mode change during this run.
            if (fullAccessResumeId === state.sessionId && initMessage.data.permissionMode === 'default'
              && !await restoreFullAccess(cquery, state.sessionId, opts.seat?.launchArgs ?? [])) {
              yield { type: 'permission_mode_changed', permissionMode: 'supervised' }
            }
            fullAccessResumeId = null
            if (servers && msg.type === 'system' && msg.subtype === 'init') {
              for (const { name, status } of msg.mcp_servers ?? []) {
                if (status === 'pending') (pendingServers ??= new Set()).add(name)
                else reportServer(name, status)
              }
            }
          }

          if (pendingServers && (msg.type === 'assistant' || msg.type === 'result')) {
            const pending = pendingServers
            pendingServers = undefined
            void cquery.mcpServerStatus().then(rows => {
              for (const row of rows) if (pending.has(row.name)) reportServer(row.name, row.status)
            }).catch(() => {})
          }

          logRawClaudeEvent(state.sessionId, msg)
          if (schedules.hidesMessage(msg)) continue
          appCapture?.observe(msg)
          input?.observe(msg)

          const fork = forks.isFollowing || msg.type === 'system' ? await forks.accept(msg, state.sessionId) : undefined
          const normalized = [...schedules.takeChanges(), ...(fork?.events ?? []), ...(fork?.handled ? [] : normalizer.push(msg))]
          for (const evt of normalized) {
            if (evt.type === 'background_task_started') backgroundTasks.add(evt.taskId)
            else if (evt.type === 'background_task_settled') backgroundTasks.delete(evt.taskId)
          }
          const resultMessage = msg.type === 'result' ? msg as ResultEvent : null
          if (resultMessage && !isAbortSeamResult(resultMessage)) {
            sawResult = true
            if (backgroundTasks.size === 0) input?.seal()
            await appCapture?.settled()
            const contextUsage = await readContextUsage(cquery)
            if (contextUsage) yield { type: 'usage', context: contextUsage }
            if (state.sessionId && opts.onTurnComplete) {
              try {
                const changedFiles = await opts.onTurnComplete({ partial: false, userMessagePreview })
                if (changedFiles) yield { type: 'session_changed_files_updated', paths: changedFiles }
              }
              catch (e) { log.warn('on_turn_complete_failed', { error: e instanceof Error ? e.message : String(e) }) }
            }
          }
          if (msg.type === 'result' && sawResult && backgroundTasks.size === 0) input?.close()
          if (resultMessage && !isAbortSeamResult(resultMessage)) agentIdle = true
          else if (msg.type === 'assistant' || msg.type === 'user' || msg.type === 'stream_event') agentIdle = false
          const stoppedTaskSettled = normalized.some((evt) => evt.type === 'background_task_settled' && stoppedTasks.has(evt.taskId))
          if (stoppedTaskSettled && sawResult && agentIdle && backgroundTasks.size === 0) input?.close()
          for (const evt of normalized) {
            if (evt.type === 'session_init' && opts.persistSession !== false && initMessage.success
              && claudeAutoFallsBack(opts.permissionMode, opts.seat?.launchArgs ?? [], initMessage.data.permissionMode)) {
              const checkoutScope = opts.seat?.user ? await realPathOf(cwd) : undefined
              const restriction = await claudeAutoModeRestriction(
                cwd, claudeConfigDir(opts.seat), opts.seat?.launchArgs ?? [], claudeOptions.settingSources ?? [],
                undefined, checkoutScope,
              ).catch(() => null)
              yield { ...evt, claudeAutoFallback: { restriction } }
            } else yield evt
          }
        }

        for (const event of await forks.finish(state.sessionId, true)) yield event

        const unreported = normalizer.takeUnreportedUsage()
        if (unreported) yield unreported
        resolveResult({
          sessionId: state.sessionId,
          toolCallCount: normalizer.summary.toolCallCount,
          permissionDenials: normalizer.summary.permissionDenials,
          executedModel: normalizer.summary.executedModel,
          exitCode: 0,
          signal: null,
        })
      } catch (err: any) {
        for (const event of await forks.finish(state.sessionId, true)) yield event
        const unreported = normalizer.takeUnreportedUsage()
        if (unreported) yield unreported
        const isAbort = abortController.signal.aborted || err?.name === 'AbortError'
        if (isAbort) {
          if (state.sessionId && opts.onTurnComplete) {
            try {
              const changedFiles = await opts.onTurnComplete({ partial: true, userMessagePreview })
              if (changedFiles) yield { type: 'session_changed_files_updated', paths: changedFiles }
            }
            catch (e) { log.warn('on_turn_complete_abort_failed', { error: e instanceof Error ? e.message : String(e) }) }
          }
          resolveResult({
            sessionId: state.sessionId,
            toolCallCount: normalizer.summary.toolCallCount,
            permissionDenials: normalizer.summary.permissionDenials,
            executedModel: normalizer.summary.executedModel,
            exitCode: null,
            signal: 'SIGINT',
          })
        } else {
          rejectResult(err instanceof Error ? err : new Error(String(err)))
        }
      } finally {
        input?.close()
      }
    })()

    const stopTask = async (taskId: string): Promise<boolean> => {
      if (!activeQuery) return false
      if (isScheduleTaskId(taskId)) {
        if (!schedules.stop(taskId)) return false
        backgroundTasks.delete(taskId)
        if (sawResult && agentIdle && backgroundTasks.size === 0) input?.close()
        return true
      }
      stoppedTasks.add(taskId)
      try {
        await activeQuery.stopTask(taskId)
      } catch (error) {
        stoppedTasks.delete(taskId)
        backgroundTasks.delete(taskId)
        if (sawResult && agentIdle && backgroundTasks.size === 0) input?.close()
        throw error
      }
      return true
    }

    return { events, result, stopTask }
  }

  async loadedCommands(opts: { cwd: string; model?: string | null; seat?: ClaudeSeat }): Promise<ClaudeLoadedCommands> {
    const abortController = new AbortController()
    async function* emptyInput(): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
      yield* []
    }

    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const cquery = query({
      prompt: emptyInput(),
      options: {
        cwd: resolveHomePath(opts.cwd),
        model: opts.model ?? undefined,
        abortController,
        settingSources: CLAUDE_TURN_SETTING_SOURCES,
        pathToClaudeCodeExecutable: await seatExecutable(opts.seat),
        plugins: [{type: 'local', path: solusPluginsDir()}],
        ...claudeLaunch(opts.seat),
      },
    })
    const drain = (async () => { try { for await (const _ of cquery) {  } } catch {  } })()
    try {
      const commands = await cquery.supportedCommands()
      const usage = await cquery.getContextUsage({ detail: 'summary' }).catch((error) => {
        log.warn('claude_loaded_skills_failed', { error: error instanceof Error ? error.message : String(error) })
        return null
      })
      return {
        commands: commands.map((c) => ({
          name: c.name,
          description: c.description,
          argumentHint: c.argumentHint || undefined,
          aliases: c.aliases,
        })),
        skills: usage?.skills?.skillFrontmatter ?? [],
      }
    } finally {
      abortController.abort()
      await drain.catch(() => {})
    }
  }

  async reportedModels(): Promise<ModelInfo[]> {
    const abortController = new AbortController()
    async function* emptyInput(): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
      yield* []
    }
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const modelsQuery = query({
      prompt: emptyInput(),
      options: { ...usageQueryOptions(await resolveClaudeExecutable(), undefined, abortController), settingSources: ['user'] },
    })
    const drain = (async () => { try { for await (const _ of modelsQuery) {  } } catch {  } })()
    try {
      await modelsQuery.initializationResult()
      const waitMs = gatewayDiscoveryWaitMs(claudeEnv(), await userSettingsEnv())
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs))
      return await modelsQuery.supportedModels()
    } finally {
      abortController.abort()
      await drain.catch(() => {})
    }
  }

  async readUsageReport(seat?: ClaudeSeat): Promise<ClaudeUsageReport | null> {
    if (seat?.envToken) return null
    const executable = seat?.binaryPath && seat.binaryPath !== 'claude'
      ? seat.binaryPath
      : await resolveClaudeExecutable()
    try {
      return await this.readUsageFromApi(executable, seat)
    } catch (error) {
      log.warn('claude_usage_api_failed', { error: error instanceof Error ? error.message : String(error) })
    }
    return this.readUsageFromSlashCommand(executable, seat)
  }

  private async readUsageFromApi(executable: string, seat?: ClaudeSeat): Promise<ClaudeUsageReport | null> {
    const abortController = new AbortController()
    async function* emptyInput(): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
      yield* []
    }
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const usageQuery = query({
      prompt: emptyInput(),
      options: usageQueryOptions(executable, seat, abortController),
    })
    const drain = (async () => { try { for await (const _ of usageQuery) {  } } catch {  } })()
    try {
      if (typeof usageQuery.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== 'function') {
        throw new Error('usage API not available in this Claude Agent SDK')
      }
      const [response, identity] = await Promise.all([
        usageQuery.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        usageIdentity(usageQuery),
      ])
      const report = claudeUsageFromApi(response)
      return report && claudeUsageWithAccount(report, identity)
    } finally {
      abortController.abort()
      await drain.catch(() => {})
    }
  }

  private async readUsageFromSlashCommand(executable: string, seat?: ClaudeSeat): Promise<ClaudeUsageReport | null> {
    const abortController = new AbortController()
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const usageQuery = query({ prompt: '/usage', options: usageQueryOptions(executable, seat, abortController) })
    const identity = usageIdentity(usageQuery)
    try {
      for await (const message of usageQuery) {
        if (message.type !== 'result') continue
        if (message.subtype !== 'success') {
          log.warn('usage_report_failed', { subtype: message.subtype, seat: seat?.home ?? null })
          return null
        }
        const windows = parseClaudeUsageReport(message.result)
        if (!windows?.fiveHour || !windows?.weekly) {
          log.warn('usage_report_partially_parsed', {
            hasFiveHour: !!windows?.fiveHour,
            hasWeekly: !!windows?.weekly,
          })
        }
        return windows && claudeUsageWithAccount({ ...windows, planType: null }, await identity)
      }
      return null
    } finally {
      abortController.abort()
    }
  }
}
