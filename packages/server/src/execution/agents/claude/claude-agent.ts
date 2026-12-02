import type { ProviderStartupPhase } from '@solus/contracts/provider-startup'
import { RUNNING_SERVER_PROVIDER_ENV, RUNNING_SERVER_SESSION_ENV } from '@solus/contracts/running-servers'
import { readFile } from 'fs/promises'
import { spawn } from 'child_process'
import { homedir } from 'os'
import { join } from 'path'
import { Options, query, type CanUseTool, type ModelInfo, type OnElicitation, type PermissionMode as SdkPermissionMode, type Query, type Settings } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeAppCapture, type ClaudeMcpApp } from './claude-mcp-apps'
import { CLAUDE_TURN_SETTING_SOURCES, claudeAutoFallsBack, claudeAutoModeRestriction } from './claude-auto-mode'
import { ClaudeForkedSkills, claudeMessagesWithForkPoll } from './claude-forked-skills'
import { ClaudeTurnNormalizer, isAbortSeamResult } from './claude-event-normalizer'
import { resumeCompactionDialog } from './claude-resume-compaction'
import { TurnInputChannel } from './claude-turn-input'
import { resolveClaudeToolSearchOverride } from './claude-tool-search'
import { claudeRunSkip } from './claude-cli-skip'
import type { RunCliSkip } from '../../../integrations/cli-skips'
import { createLogger } from '../../../logger'
import { realPathOf } from '../../../paths'
import { resolveHomePath } from '../../../platform/paths'
import { endTreeAfterExit } from '../../../platform/process-tree'
import { agentExecutables, findOnPath, getCliPath, launchedProcess, startableCommand, warmCliPath, type ProcessUser } from '../../../cli-env'
import { solusPluginsDir } from '../plugins'
import { claudeUsageFromApi, parseClaudeUsageReport } from './claude-usage'
import { gatewayDiscoveryWaitMs } from './claude-models'
import { toContextBreakdown } from './claude-context-usage'
import type { ClaudeUsageReport, ClaudeUsageWindows } from './claude-usage'
import type { AgentSlashCommand, ContextUsage, NormalizedEvent, PermissionMode, ReasoningEffort } from '@solus/contracts/types'
import type { ResultEvent } from '@solus/contracts/claude-types'
import { isScheduleTaskId, ScheduledWakes } from './scheduled-wakes'
import { z } from 'zod'

const log = createLogger('ClaudeAgent', 'claude-agent.ts')
/** A detail row keeps its own name plus wherever it came from. */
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

/**
 * The SDK's own accounting of the window it is about to send: exact totals, the
 * real limit for this model (not the profile's guess), and the threshold it will
 * auto-compact at. Reported per turn because all three move — a compaction drops
 * the total, and the threshold follows whatever the CLI is configured with.
 * Returns null when the CLI predates the control request, leaving the meter on
 * the per-message figures the normalizer derives.
 */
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
      // The same response already carries what fills the window, so the
      // breakdown costs nothing beyond the call this turn already makes.
      ...toContextBreakdown(report),
    }
  } catch (e) {
    log.warn('context_usage_read_failed', { error: e instanceof Error ? e.message : String(e) })
    return null
  }
}

function logRawClaudeEvent<T>(sessionId: string | null, msg: T): void {
  if (isNormalStreamingTextEvent(msg)) return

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

// Harness built-ins that schedule work as cloud agents. Solus owns durable
// recurring work through its own automation domain (`manage_automations`), which
// runs on this host with the session's project and provider. Leaving these
// reachable only offers a wrong way to answer "remind me every morning", so the
// tools are withheld rather than argued against in the system prompt.
// `allowedTools` cannot do this — it auto-approves, it does not filter.
// CronCreate, CronDelete, and CronList stay: they schedule a prompt in this
// session, and the query stays open while one is pending (ScheduledWakes).
//
// The person's claude.ai connector to Solus is withheld too. A run already has
// every Solus tool as `mcp__solus__*`, bound to its session. Through the
// connector the same tools reach the host as an outside app, with no session:
// a session it starts has no parent, reports to no one, and works in the home
// folder.
const BLOCKED_TOOLS = [
  'RemoteTrigger',
  'Skill(schedule)',
  'mcp__claude_ai_Solus',
]

// Setup installs Claude on the host; the app does not ship the SDK's CLI.
// Wait for PATH discovery before querying, and check the file on every request
// so an install or removal after boot is visible without restarting Solus.
export async function resolveClaudeExecutable(): Promise<string> {
  const path = await warmCliPath()
  let executable = findOnPath('claude', path)
  // The SDK cannot start an npm `.cmd` shim, but it runs a `.js` entry with Node itself.
  if (executable && process.platform === 'win32') {
    const command = startableCommand('claude', { PATH: path })
    executable = command.args[0] ?? (/\.(exe|com)$/i.test(command.file) ? command.file : null)
  }
  if (!executable) {
    throw new Error('Claude Code was not found on this host. Install it through Solus setup, then try again.')
  }
  return executable
}

/** The Claude login a turn runs on: a config directory and, for a pasted setup-token, the token. */
export interface ClaudeSeat {
  home: string
  binaryPath?: string
  idleCompaction?: 'onReturn' | 'off'
  autoCompactWindow?: number
  autoMemoryOff?: boolean
  launchArgs?: string[]
  environmentOverrides?: NodeJS.ProcessEnv
  /** The host's own login: the CLI stays on its defaults and the host process env passes through. */
  isHostLogin?: boolean
  envToken?: string
  /** A member's environment from their acting identity: their own home, and nothing of the host's. */
  env?: NodeJS.ProcessEnv
  /** The member's OS user on a shared host (docs/plans/member-isolation.md §3): the CLI runs as them. */
  user?: ProcessUser
}

/**
 * The child environment. The host login keeps the host process env and uses
 * the resolved CLI PATH on macOS and Linux. The host's API key still applies.
 * A member's seat starts from the member's clean environment
 * (plans/019-acting-identity.md), so no API key, token, key agent or helper the
 * server carries answers for them.
 *
 * The CLI names Solus as its entrypoint. Without it the SDK sends `sdk-ts`, or
 * an entrypoint the host inherited, such as `claude-desktop` when Solus started
 * from inside a Claude Code session. A provider instance's own env still wins.
 */
export function claudeEnv(seat?: ClaudeSeat): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...(seat?.env ?? process.env), CLAUDE_CODE_ENABLE_TASKS: '0', CLAUDE_CODE_ENTRYPOINT: 'solus' }
  if (!seat?.env && process.platform !== 'win32') env.PATH = getCliPath()
  const configuredBinary = seat?.binaryPath
  const binary = configuredBinary && configuredBinary !== 'claude' ? configuredBinary
    : seat?.user ? null : findOnPath('claude', env.PATH ?? '')
  // This package is selected by Solus. Claude must not install a second copy.
  if (binary && agentExecutables.claude.owns(binary)) env.DISABLE_AUTOUPDATER = '1'
  if (!seat) return env
  if (!seat.isHostLogin) {
    delete env.ANTHROPIC_API_KEY
    delete env.CLAUDE_CODE_OAUTH_TOKEN
    // A member who is their own Linux user keeps the CLI's own `~/.claude`.
    if (!seat.user) env.CLAUDE_CONFIG_DIR = seat.home
  }
  if (seat.envToken) env.CLAUDE_CODE_OAUTH_TOKEN = seat.envToken
  return { ...env, ...seat.environmentOverrides }
}

/** The folder the CLI reads as `~/.claude` for a seat: where its user skills and plugins are. */
export function claudeConfigDir(seat?: ClaudeSeat): string {
  const env = claudeEnv(seat)
  return env.CLAUDE_CONFIG_DIR?.trim() || join(env.HOME ?? homedir(), '.claude')
}

/**
 * How the SDK starts the CLI: its environment and, where Solus must own the
 * process, a spawn of its own. A member who is their own Linux user starts
 * through the member switch. A turn that can be stopped (`stopSignal`) starts its
 * CLI as the leader of a new process group on POSIX, and when the turn ends, by a
 * Stop or by itself, Solus ends what the turn left running (`endTreeAfterExit`). Elsewhere the SDK's own spawn stays,
 * which waits for stderr before it reports an exit and puts stderr in its error.
 */
export function claudeLaunch(seat?: ClaudeSeat, stopSignal?: AbortSignal): Pick<Options, 'env' | 'spawnClaudeCodeProcess'> {
  const launch: Pick<Options, 'env' | 'spawnClaudeCodeProcess'> = { env: claudeEnv(seat) }
  const user = seat?.user
  const ownsGroup = !!stopSignal && process.platform !== 'win32'
  if (user || ownsGroup || seat?.launchArgs?.length) {
    launch.spawnClaudeCodeProcess = (options) => {
      const run = launchedProcess({ env: options.env, user }, options.command, [...options.args, ...(seat?.launchArgs ?? [])])
      const child = spawn(run.file, run.args, { cwd: resolveHomePath(options.cwd ?? homedir()), env: run.env, signal: options.signal, stdio: ['pipe', 'pipe', 'pipe'], detached: ownsGroup })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        const text = chunk.trim()
        if (text) log.warn('claude_cli_stderr', { uid: user?.uid, text })
      })
      if (ownsGroup && stopSignal) {
        // Read the tree once, while the CLI is still alive: at a Stop, or when the
        // SDK closes stdin because the turn is over. The CLI persists only for one
        // turn, so either way it is about to exit. The abort listener is added
        // before the SDK's own, so it runs before the CLI is told to exit.
        let ending = false
        const endTree = () => {
          if (ending) return
          ending = true
          endTreeAfterExit(child)
        }
        if (stopSignal.aborted) endTree()
        else stopSignal.addEventListener('abort', endTree, { once: true })
        // Before the end, not at 'finish': by then the CLI can have exited and its children are reparented.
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
  /** A plain string for a one-shot turn (background/utility runs), or a
   *  TurnInputChannel (streaming input mode) for session turns, whose stream is
   *  held open across the turn so it can be steered while the agent loop runs. */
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
  mcpServers?: Options['mcpServers']
  systemPromptAppend?: string
  maxTurns?: number
  maxBudgetUsd?: number
  /** Load no settings, CLAUDE.md, plugins, or MCP servers beyond `mcpServers`,
   *  and no built-in tool but WebFetch when `webAccess` is set. */
  bare?: { webAccess: boolean }
  canUseTool?: CanUseTool
  /** Answers MCP elicitations; without it the SDK declines them. */
  onElicitation?: OnElicitation
  persistSession?: boolean
  abortController?: AbortController
  /** Persists the turn and returns the authoritative net session paths. */
  reportStartupPhase?: (phase: ProviderStartupPhase) => void
  onTurnComplete?: (facts: { partial: boolean; userMessagePreview: string }) => Promise<string[] | null>
  /** When true, the SDK creates a new forked session branching from opts.sessionId. */
  forkSession?: boolean
  /** Assistant message UUID through which the resumed fork includes history. */
  resumeSessionAt?: string
  /** Run on this member's login instead of the host's. */
  seat?: ClaudeSeat
  /** Saves the MCP App of a tool call that one of Claude's own servers answered. */
  onMcpApp?: (app: ClaudeMcpApp) => Promise<void>
  /** The servers Solus runs in this run: the CLI leaves out its own copies (`claudeDeniedMcpServers`). */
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
  /** Stop one background task on the open query without ending the turn.
   *  False before the query exists; the SDK settles the task through its
   *  usual `task_updated` / `task_notification` events. */
  stopTask(taskId: string): Promise<boolean>
}

const autoAllow: CanUseTool = async (_toolName, input) => ({ behavior: 'allow', updatedInput: input })

/**
 * Session-agnostic wrapper around the Claude Agent SDK. Consumers get a stream
 * of normalized events plus a result promise — no EventEmitter, no IpcContext,
 * no permission UI. Usable for background tasks (title/summary generation)
 * and composed into `ClaudeBackend` for session-tied runs.
 */
/** The email Claude Code is signed in with. Null when it has none (an API key) or the
 *  SDK cannot say; the usage read never fails for it. */
async function accountEmailOf(usageQuery: Query): Promise<string | null> {
  try {
    return (await usageQuery.accountInfo()).email?.trim() || null
  } catch {
    return null
  }
}

/** Quota is account-wide, so a usage read deliberately runs outside any
 *  project: no settings, no session file, nothing to leak into a transcript. */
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

/** The `env` of the host user's settings.json; empty when it has none or cannot be read. */
async function userSettingsEnv(): Promise<Record<string, string | number | boolean>> {
  try {
    const settings = JSON.parse(await readFile(join(claudeConfigDir(), 'settings.json'), 'utf8'))
    return settingsEnvSchema.safeParse(settings).data?.env ?? {}
  } catch {
    return {}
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
      // The CLI leaves TodoWrite out of the Claude 5 preset; naming it here adds
      // it back so the progress tracker still fills (see claude-event-normalizer).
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
      strictMcpConfig: !!opts.bare,
      canUseTool: opts.canUseTool ?? autoAllow,
      permissionMode: sdkPermissionMode,
      allowDangerouslySkipPermissions: sdkPermissionMode === 'bypassPermissions',
      fastMode: opts.fastMode ?? false,
      persistSession: opts.persistSession ?? true,
      extraArgs: { 'replay-user-messages': null },
      // Each turn end says which session schedules will wake this query later.
      hooks: {
        Stop: [{
          hooks: [async (hookInput) => {
            if (hookInput.hook_event_name === 'Stop') schedules.report(hookInput.session_crons)
            return {}
          }],
        }],
      },
      ...claudeLaunch(opts.seat, abortController.signal),
      env: { ...claudeEnv(opts.seat), [RUNNING_SERVER_SESSION_ENV]: opts.solusSessionId ?? '', [RUNNING_SERVER_PROVIDER_ENV]: 'claude-code' },
    }
    if (opts.seat?.idleCompaction) {
      claudeOptions.supportedDialogKinds = ['resume_return']
      claudeOptions.onUserDialog = resumeCompactionDialog(opts.seat.idleCompaction, opts.canUseTool)
    }
    if (opts.mcpServers) claudeOptions.mcpServers = opts.mcpServers
    if (opts.onElicitation) claudeOptions.onElicitation = opts.onElicitation
    if (opts.bare) claudeOptions.tools = bareTools
    // Flag settings: they beat the user's and the project's settings.json.
    let flagSettings: Settings | undefined
    if (!opts.disableReasoning) {
      claudeOptions.effort = opts.reasoningEffort ?? 'high'
      // Request readable summaries without changing the model's thinking budget.
      claudeOptions.thinking = { type: 'adaptive', display: 'summarized' }
      claudeOptions.extraArgs = { ...claudeOptions.extraArgs, 'thinking-display': 'summarized' }
      flagSettings = { showThinkingSummaries: true }
    }

    if (opts.seat?.autoCompactWindow) flagSettings = { ...flagSettings, autoCompactWindow: opts.seat.autoCompactWindow }
    if (opts.seat?.autoMemoryOff) flagSettings = { ...flagSettings, autoMemoryEnabled: false }
    const cliSkip = claudeRunSkip(opts)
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
    const normalizer = new ClaudeTurnNormalizer()

    let resolveResult!: (v: ClaudeRunResult) => void
    let rejectResult!: (e: Error) => void
    const result = new Promise<ClaudeRunResult>((res, rej) => {
      resolveResult = res
      rejectResult = rej
    })

    const input = opts.prompt instanceof TurnInputChannel ? opts.prompt : null
    const promptInput = opts.prompt instanceof TurnInputChannel ? opts.prompt.stream : opts.prompt
    const userMessagePreview = (input?.previewText ?? String(opts.prompt)).slice(0, 200)
    let activeQuery: Query | null = null
    // A task stopped here does not wake the main agent, so no continuation
    // result follows its settle to close the stream.
    const stoppedTasks = new Set<string>()
    // A turn is over once its result lands, but the SDK keeps the query open
    // while backgrounded sub-agents finish. Closing the input stream is what
    // ends the query, so hold it open until nothing is still in flight —
    // otherwise those tasks get cut off mid-run.
    let sawResult = false
    // Tracked by id, not counted: a task settles twice (`task_updated` and
    // `task_notification` both normalize to `background_task_settled`), so a
    // counter drains ahead of the real work and closes the stream mid-turn.
    // Pending session schedules are here too, as `schedule:<id>`.
    const backgroundTasks = new Set<string>()
    // Whether the main agent is between turns: a steered message starts a new
    // turn on the same query, and closing under it would fail its tool calls.
    let agentIdle = false

    const configDirectory = claudeConfigDir(opts.seat)
    const forks = new ClaudeForkedSkills(join(configDirectory, 'projects'), cwd, abortController.signal, opts.persistSession !== false, opts.seat?.user)
    const events = (async function* (): AsyncGenerator<NormalizedEvent> {
      try {
        const configuredBinary = opts.seat?.binaryPath
        const executable = configuredBinary && (configuredBinary !== 'claude' || opts.seat?.user)
          ? configuredBinary : await resolveClaudeExecutable()
        const toolSearch = opts.bare ? undefined : await resolveClaudeToolSearchOverride(cwd, configDirectory, claudeOptions.env)
        abortController.signal.throwIfAborted()
        if (toolSearch) flagSettings = { ...flagSettings, env: { ENABLE_TOOL_SEARCH: toolSearch } }
        const cquery = query({
          prompt: promptInput,
          options: { ...claudeOptions, settings: flagSettings, pathToClaudeCodeExecutable: executable },
        })
        activeQuery = cquery
        cliSkip.report()
        const appCapture = opts.onMcpApp ? new ClaudeAppCapture(cquery, opts.onMcpApp) : null

        let startup: 'starting' | 'connecting' | 'done' = 'starting'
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
          }

          logRawClaudeEvent(state.sessionId, msg)
          appCapture?.observe(msg)

          // The Stop hook runs before the turn's result, so a schedule it
          // reported counts before the result decides whether to close.
          const fork = forks.isFollowing || msg.type === 'system' ? await forks.accept(msg, state.sessionId) : undefined
          const normalized = [...schedules.takeChanges(), ...(fork?.events ?? []), ...(fork?.handled ? [] : normalizer.push(msg))]
          for (const evt of normalized) {
            if (evt.type === 'background_task_started') backgroundTasks.add(evt.taskId)
            else if (evt.type === 'background_task_settled') backgroundTasks.delete(evt.taskId)
          }
          // An aborted request is reported as a result before the SDK restarts
          // its loop on the same query. Closing the input there would pull the
          // stream out from under the restart, and `canUseTool` rides that same
          // stream — every later permission request would fail with
          // "AbortError: Stream closed".
          // SAFETY: The SDK message type discriminant identifies its result contract.
          const resultMessage = msg.type === 'result' ? msg as ResultEvent : null
          if (resultMessage && !isAbortSeamResult(resultMessage)) {
            sawResult = true
            // A background task keeps the SDK query and its input loop alive, so
            // Enter must still be able to steer the main agent while that task is
            // running. With no background work, refuse input during the snapshot
            // gap: `input.close()` below can lag and nothing would read it again.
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
          // Close only at a result. A settling background task is not an end: the
          // SDK restarts its loop to hand the notification to the main agent, and
          // `canUseTool` rides this stream, so closing on the settle made every
          // permission request in that continuation — AskUserQuestion above all —
          // fail with "AbortError: Stream closed". That continuation reports its
          // own result, which is where the last task in flight gets to close.
          if (msg.type === 'result' && sawResult && backgroundTasks.size === 0) input?.close()
          if (resultMessage && !isAbortSeamResult(resultMessage)) agentIdle = true
          else if (msg.type === 'assistant' || msg.type === 'user' || msg.type === 'stream_event') agentIdle = false
          // The last task was stopped here while the agent was idle: no result
          // comes after it, so this settle is where the query ends.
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

        // A query can end without the result that reports the turn's spend.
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
        // A stopped or failed turn never reaches its result; what its calls
        // already spent is still spent.
        const unreported = normalizer.takeUnreportedUsage()
        if (unreported) yield unreported
        const isAbort = abortController.signal.aborted || err?.name === 'AbortError'
        if (isAbort) {
          normalizer.interrupt()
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
        // An aborted or failed turn never reaches the result path above; release
        // the stream so the query can't be left waiting on input that never comes.
        input?.close()
      }
    })()

    const stopTask = async (taskId: string): Promise<boolean> => {
      if (!activeQuery) return false
      if (isScheduleTaskId(taskId)) {
        // No call deletes a session schedule: it ends with the process, so an
        // idle query with nothing else running closes here.
        schedules.drop(taskId)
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

  /**
   * Fetch the slash commands the SDK reports at init (built-ins, custom, skills)
   * for a working directory. Opens a short-lived streaming query — the only mode
   * in which `supportedCommands()` is available — drives it to init, reads the
   * commands, then tears it down. No turn is ever sent.
   */
  async supportedCommands(opts: { cwd: string; model?: string | null; seat?: ClaudeSeat }): Promise<AgentSlashCommand[]> {
    const abortController = new AbortController()
    // Streaming input mode (an async-iterable prompt) is required for
    // `supportedCommands()`. This input yields no turn — it just stays open
    // until we abort, so the subprocess lives long enough to report its init.
    async function* emptyInput(): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
      yield* []
    }

    const cquery = query({
      prompt: emptyInput(),
      options: {
        cwd: resolveHomePath(opts.cwd),
        model: opts.model ?? undefined,
        abortController,
        settingSources: ['user', 'project'],
        pathToClaudeCodeExecutable: await resolveClaudeExecutable(),
        plugins: [{type: 'local', path: solusPluginsDir()}],
        ...claudeLaunch(opts.seat),
      },
    })
    // Drive the subprocess so the init handshake completes; messages are ignored.
    const drain = (async () => { try { for await (const _ of cquery) { /* until aborted */ } } catch { /* aborted */ } })()
    try {
      const commands = await cquery.supportedCommands()
      return commands.map((c) => ({
        name: c.name,
        description: c.description,
        argumentHint: c.argumentHint || undefined,
        aliases: c.aliases,
      }))
    } finally {
      abortController.abort()
      await drain.catch(() => {})
    }
  }

  /**
   * The models Claude Code reports for the host. User settings load because a
   * gateway is usually set there. With gateway discovery on, the process stays
   * open for Claude Code's discovery timeout first, so the list has the
   * gateway's models on a new config folder. No turn is ever sent.
   */
  async reportedModels(): Promise<ModelInfo[]> {
    const abortController = new AbortController()
    async function* emptyInput(): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
      yield* []
    }
    const modelsQuery = query({
      prompt: emptyInput(),
      options: { ...usageQueryOptions(await resolveClaudeExecutable(), undefined, abortController), settingSources: ['user'] },
    })
    const drain = (async () => { try { for await (const _ of modelsQuery) { /* until aborted */ } } catch { /* aborted */ } })()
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

  /**
   * Read the subscription quota windows and plan tier. Asks the SDK's
   * structured usage API first, which gives exact reset times; falls back to
   * the `/usage` text report when this SDK lacks the method or the call fails.
   * Under a pasted setup-token the account has no plan limits to read
   * (proof of 2026-09-04), so a token seat is not probed at all.
   */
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
    const windows = await this.readUsageFromSlashCommand(executable, seat)
    return windows && { ...windows, planType: null }
  }

  /** Throws when the method is missing or fails, so the caller falls back. */
  private async readUsageFromApi(executable: string, seat?: ClaudeSeat): Promise<ClaudeUsageReport | null> {
    const abortController = new AbortController()
    // Streaming input with no turn, as in `supportedCommands`: control requests
    // need an open process, and no prompt ever reaches the model.
    async function* emptyInput(): AsyncGenerator<never> {
      await new Promise<void>((resolve) =>
        abortController.signal.addEventListener('abort', () => resolve(), { once: true }))
      yield* []
    }
    const usageQuery = query({
      prompt: emptyInput(),
      options: usageQueryOptions(executable, seat, abortController),
    })
    const drain = (async () => { try { for await (const _ of usageQuery) { /* until aborted */ } } catch { /* aborted */ } })()
    try {
      if (typeof usageQuery.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== 'function') {
        throw new Error('usage API not available in this Claude Agent SDK')
      }
      // Only the rate limits are read: skip the scan of local transcripts that
      // fills `behaviors`, which takes 5+ s on a large history.
      const [response, accountEmail] = await Promise.all([
        usageQuery.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        accountEmailOf(usageQuery),
      ])
      const report = claudeUsageFromApi(response)
      // The email lets the usage page show one account for hosts signed in to the same one.
      return report && { ...report, accountEmail }
    } finally {
      abortController.abort()
      await drain.catch(() => {})
    }
  }

  /** Runs `/usage` headless and parses its text. The slash command costs $0
   *  and zero turns — it never reaches the model. */
  private async readUsageFromSlashCommand(executable: string, seat?: ClaudeSeat): Promise<ClaudeUsageWindows | null> {
    const abortController = new AbortController()
    const usageQuery = query({ prompt: '/usage', options: usageQueryOptions(executable, seat, abortController) })
    try {
      for await (const message of usageQuery) {
        if (message.type !== 'result') continue
        if (message.subtype !== 'success') {
          // Silent before: a meter that stays empty had nothing in the log to explain it.
          log.warn('usage_report_failed', { subtype: message.subtype, seat: seat?.home ?? null })
          return null
        }
        const windows = parseClaudeUsageReport(message.result)
        // A half-read report is the signature of a wording change, and the
        // missing window silently disappears from the panel. Keep the text that
        // defeated the parser so the next occurrence is diagnosable.
        if (!windows?.fiveHour || !windows?.weekly) {
          log.warn('usage_report_partially_parsed', {
            hasFiveHour: !!windows?.fiveHour,
            hasWeekly: !!windows?.weekly,
            report: message.result,
          })
        }
        return windows
      }
      return null
    } finally {
      abortController.abort()
    }
  }
}
