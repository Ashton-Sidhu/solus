/**
 * Google Antigravity as an ACP agent.
 *
 * The launch environment, the sign-in errors, the login arguments, and the
 * tool titles port T3 Code (`pingdotgg/t3code` commit b8ef0600,
 * `apps/server/src/provider/antigravityAuthSupport.ts` and
 * `apps/server/src/provider/acp/AntigravityAcpSupport.ts`):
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
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { resolveHostAntigravity, launchedProcess, launchOptions } from '../../../cli-env'
import { resolveHomePath } from '../../../platform/paths'
import type { TodoItem } from '@solus/contracts/types'
import type { AgentRunRequest } from '../agent-runner'
import type { AcpAgent } from './acp-agent'
import { ANTIGRAVITY_APP_DATA_DIR, type AntigravityAuth, antigravityAuthOf, antigravityEnvironment, hostAntigravityProfile, prepareAntigravityProfile } from './antigravity-auth'
import { linkHostGeminiConfig, listAntigravitySkills } from './antigravity-skills'
import { presentAntigravitySubagentTool } from './antigravity-subagents'
import { antigravityFailureNotice, watchAntigravityTurnOutcome } from './antigravity-turn-outcome'
import { AcpRequestError } from './acp-connection'
import type { AcpInitializeResult, AcpToolCall } from './acp-protocol'
import type { AcpPlanTool, AcpStepsTool, AcpToolPresentation } from './acp-turn-normalizer'
import { TOOL_CALL, TOOL_SEARCH } from '../tools/deferred-tool-proxy'
import { waitForAntigravityMcp } from './antigravity-mcp-readiness'
import { antigravityChildCalls } from './antigravity-children'
import { readAntigravityUsageLimits } from './antigravity-usage'
import { antigravityHasSession, antigravitySessionOfFile, antigravityStorageRoot, exportAntigravitySession, readAntigravityExecutedModel, readAntigravityPendingReply, readAntigravityTaskCommand, removeAntigravityProbeSession } from './antigravity-session-files'
import { antigravityLifecycle } from './antigravity-lifecycle'
import { antigravityProfileListsMcpServers, antigravityWritingProfile, isAntigravityWritingRun, writingProfileFits } from './antigravity-writing-profile'
import { antigravityRuntimeRefusal, antigravityRuntimeVersion } from '../../../updates/antigravity-software-adapter'
import type { TurnSeat } from '../../seats/seat-manager'

export const ANTIGRAVITY_COMMAND = 'agy'

export function antigravityArgs(profile: string, options: { login?: boolean } = {}): string[] {
  const args = ['acp', '--gemini-dir', profile, '--app-data-dir', ANTIGRAVITY_APP_DATA_DIR]
  if (options.login) args.push('--login')
  return args
}

const NO_BROWSER_PREFIX = 'No browser is available here'

export function isAntigravitySignInRequired(error: Error): boolean {
  return error instanceof AcpRequestError
    && (error.code === -32000 || (error.code === -32603 && error.message.startsWith(NO_BROWSER_PREFIX)))
}

const sessionMetaCapabilitySchema = z.looseObject({
  agentCapabilities: z.looseObject({
    _meta: z.looseObject({
      antigravity: z.looseObject({ systemPrompt: z.looseObject({ append: z.boolean().optional() }).optional() }).optional(),
    }).optional(),
  }).optional(),
})

export function antigravitySessionMeta(initializeResult: z.core.util.JSONType | undefined, systemPrompt: string | undefined): { antigravity: { systemPrompt: { append: string } } } | undefined {
  if (!systemPrompt) return undefined
  const parsed = sessionMetaCapabilitySchema.safeParse(initializeResult)
  const appends = parsed.success && parsed.data.agentCapabilities?._meta?.antigravity?.systemPrompt?.append === true
  return appends ? { antigravity: { systemPrompt: { append: systemPrompt } } } : undefined
}

export const SOLUS_MCP_SERVER_NAME = 'solus'

const MCP_TITLE = new RegExp(`^Run mcp_${SOLUS_MCP_SERVER_NAME}_(?<tool>[A-Za-z0-9_-]+)\\??$`)
const PROXIED_MCP_TITLE = /^MCP Tool (?<tool>[A-Za-z0-9_-]+)\??$/

const proxiedInputSchema = z.looseObject({ ServerName: z.string(), ToolName: z.string(), Arguments: z.json().optional() })
const deferredCallInputSchema = z.looseObject({ name: z.string().trim().min(1), arguments: z.json().optional() })

function presentSolusTool(tool: string, rawInput: AcpToolCall['rawInput']): AcpToolPresentation {
  if (tool === TOOL_CALL) {
    const wrapped = deferredCallInputSchema.safeParse(rawInput)
    if (wrapped.success && wrapped.data.name !== TOOL_CALL && wrapped.data.name !== TOOL_SEARCH) {
      const presentation: AcpToolPresentation = { toolName: `mcp__${SOLUS_MCP_SERVER_NAME}__${wrapped.data.name}` }
      if (wrapped.data.arguments !== undefined) presentation.toolInput = JSON.stringify(wrapped.data.arguments)
      return presentation
    }
  }
  const presentation: AcpToolPresentation = { toolName: `mcp__${SOLUS_MCP_SERVER_NAME}__${tool}` }
  if (rawInput !== undefined) presentation.toolInput = JSON.stringify(rawInput)
  return presentation
}

export function nameAntigravityTool(toolCall: AcpToolCall): AcpToolPresentation | null {
  const subagent = presentAntigravitySubagentTool(toolCall)
  if (subagent) return subagent
  const title = toolCall.title?.trim() ?? ''
  const proxied = PROXIED_MCP_TITLE.exec(title)?.groups?.tool
  if (proxied) {
    const input = proxiedInputSchema.safeParse(toolCall.rawInput)
    if (!input.success || input.data.ServerName !== SOLUS_MCP_SERVER_NAME || input.data.ToolName !== proxied) return null
    return presentSolusTool(proxied, input.data.Arguments)
  }
  const tool = MCP_TITLE.exec(title)?.groups?.tool
  return tool ? presentSolusTool(tool, toolCall.rawInput) : null
}

const PROMPT_STEERING_RELEASE = [1, 5, 0] as const

export function antigravitySteersWithPrompt(initialize: AcpInitializeResult): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(antigravityRuntimeVersion(initialize.agentInfo?.version) ?? '')
  if (!match) return false
  const version = [Number(match[1]), Number(match[2]), Number(match[3])]
  for (const [index, part] of PROMPT_STEERING_RELEASE.entries()) {
    if (version[index]! !== part) return version[index]! > part
  }
  return true
}

export function antigravityAcceptsHttpMcp(initialize: AcpInitializeResult): boolean {
  return initialize.agentCapabilities?.mcpCapabilities?.http !== false
}

export function isAntigravityQuestion(toolCallId: string): boolean {
  return toolCallId.startsWith('interaction_')
}

export const ANTIGRAVITY_SIGN_IN_MESSAGE = 'Sign in to Google Antigravity on this host to continue. Type /login to sign in.'

export const ANTIGRAVITY_OWN_SERVERS_MESSAGE = 'Google Antigravity has MCP servers of its own on this host, and Solus cannot turn them off for a run of a service. Use a different agent, or remove the servers from its mcp_config.json.'

function antigravityProfileOf(request: Pick<AgentRunRequest, 'seat'>): string {
  return request.seat?.home ?? hostAntigravityProfile()
}

function antigravityLaunchSettings(request: Parameters<AcpAgent['launch']>[0]) {
  const source = antigravityProfileOf(request)
  const apiKey = request.seat?.geminiApiKey
  const auth: AntigravityAuth = apiKey ? { method: 'gemini-api-key', apiKey } : antigravityAuthOf(source)
  const base = request.seat?.launch ?? launchOptions()
  retainedStorageOf(request)
  const helper = !base.user && isAntigravityWritingRun(request) ? antigravityWritingProfile(source, auth) : null
  if (!helper) {
    prepareAntigravityProfile(source, auth, base.user ?? null)
    if (source === hostAntigravityProfile()) linkHostGeminiConfig(source)
  }
  const profile = helper ?? source
  if (request.cliSkip?.all && antigravityProfileListsMcpServers(profile)) throw new Error(ANTIGRAVITY_OWN_SERVERS_MESSAGE)
  const env = { ...antigravityEnvironment(base.env, source, auth), GEMINI_HOME: profile }
  const binary = apiKey ? ANTIGRAVITY_COMMAND : request.providerRuntime?.binaryPath || ANTIGRAVITY_COMMAND
  return { base, profile, auth, env, binary }
}

const retainedStorageByPlace = new Map<string, string>()

function retainedStorageOf(request: Pick<AgentRunRequest, 'seat'>): string | undefined {
  const launch = request.seat?.launch
  const home = launch?.user && launch.env.HOME
  if (!home) return undefined
  const retained = join(home, '.antigravity-sessions')
  retainedStorageByPlace.set(antigravityProfileOf(request), retained)
  return retained
}

function retainedStorageAt(place: string): string | undefined {
  return retainedStorageByPlace.get(place)
}

export function antigravityWritingLoadsProfileMcp(seat: TurnSeat | undefined): boolean {
  const profile = antigravityProfileOf({ seat })
  if (!seat?.launch?.user && writingProfileFits(profile, antigravityAuthOf(profile))) return false
  return antigravityProfileListsMcpServers(profile)
}

const updateStepsInputSchema = z.object({ steps: z.array(z.json()) })
const updateStepSchema = z.object({ title: z.string(), status: z.string().optional().catch(undefined) })

function todoStatusOf(status: string | undefined): TodoItem['status'] {
  if (status === 'done' || status === 'completed') return 'completed'
  return status === 'in_progress' ? 'in_progress' : 'pending'
}

export const antigravityStepsTool: AcpStepsTool = {
  isStepsCall: (toolCall) => toolCall.title === 'Run update_steps' && (toolCall.kind === undefined || toolCall.kind === 'other'),
  stepsOf(rawInput) {
    const input = updateStepsInputSchema.safeParse(rawInput)
    if (!input.success) return null
    return input.data.steps.flatMap((value) => {
      const step = updateStepSchema.safeParse(value)
      return step.success ? [{ content: step.data.title, status: todoStatusOf(step.data.status) }] : []
    })
  },
}

const daemonInputSchema = z.looseObject({ IsDaemon: z.literal(true) })

const planWriteSchema = z.looseObject({
  ArtifactMetadata: z.looseObject({ RequestFeedback: z.literal(true) }),
  Content: z.string().min(1),
  Path: z.string(),
})

export const antigravityPlanTool: AcpPlanTool = {
  planOf(toolCall) {
    const input = planWriteSchema.safeParse(toolCall.rawInput)
    return input.success ? { content: input.data.Content, path: input.data.Path } : null
  },
}

export const antigravityAgent: AcpAgent = {
  ...antigravityLifecycle,
  id: 'antigravity',
  label: 'Google Antigravity',
  readUsageLimits: readAntigravityUsageLimits,
  signInMessage: ANTIGRAVITY_SIGN_IN_MESSAGE,
  mcpServerName: SOLUS_MCP_SERVER_NAME,
  deferToolsProxy: true,
  nameTool: nameAntigravityTool,
  stepsTool: antigravityStepsTool,
  planTool: antigravityPlanTool,
  hasThread: (place, agentSessionId) => antigravityHasSession(place, agentSessionId, retainedStorageAt(place)),
  exportSession: (place, agentSessionId, outDir) => exportAntigravitySession(place, agentSessionId, outDir, retainedStorageAt(place)),
  sessionOfFile: antigravitySessionOfFile,
  placeOf: (seat) => {
    retainedStorageOf({ seat })
    return antigravityProfileOf({ seat })
  },
  refusesRuntime: (initialize) => antigravityRuntimeRefusal(initialize.agentInfo?.version),
  executedModel: (request, agentSessionId) => readAntigravityExecutedModel(antigravityStorageRoot(antigravityProfileOf(request), 'brain', retainedStorageOf(request)), agentSessionId),
  hasPendingReply: (request, agentSessionId) => readAntigravityPendingReply(antigravityStorageRoot(antigravityProfileOf(request), 'brain', retainedStorageOf(request)), agentSessionId),
  removeProbeSession: removeAntigravityProbeSession,
  startsDaemon: (toolCall) => daemonInputSchema.safeParse(toolCall.rawInput).success,
  isBackgroundCommand: (toolCall) => toolCall.kind === 'execute' &&
    toolCall.title !== 'Run schedule' && toolCall.title !== 'Running schedule' &&
    !daemonInputSchema.safeParse(toolCall.rawInput).success,
  commandOfTask: (place, agentSessionId, taskId) => readAntigravityTaskCommand(place, agentSessionId, taskId, retainedStorageAt(place)),
  childCalls: (request, threadId) => antigravityChildCalls(antigravityProfileOf(request), threadId, retainedStorageOf(request)),
  isClientRead: (title) => title === 'Running client_view_file' || title === 'Run client_view_file?',
  isSignInRequired: isAntigravitySignInRequired,
  isQuestion: isAntigravityQuestion,
  sessionMeta: antigravitySessionMeta,
  steersWithPrompt: antigravitySteersWithPrompt,
  acceptsHttpMcp: antigravityAcceptsHttpMcp,
  listCommands(workingDirectory, seat) {
    const profile = seat?.home ?? hostAntigravityProfile()
    if (profile === hostAntigravityProfile()) linkHostGeminiConfig(profile)
    return listAntigravitySkills(workingDirectory, profile)
  },
  failureNotice: antigravityFailureNotice,
  watchTurnOutcome(request, threadId) {
    return watchAntigravityTurnOutcome(antigravityProfileOf(request), threadId, retainedStorageOf(request))
  },
  async launch(request) {
    const { base, profile, auth, env, binary } = antigravityLaunchSettings(request)
    const cwd = request.cwd === undefined ? undefined : resolve(resolveHomePath(request.cwd))
    const directories = [...new Set(request.additionalDirectories?.map((path) => resolve(resolveHomePath(path))))]
      .filter((path) => path !== cwd).sort()
    const args = antigravityArgs(profile)
    const selected = !base.user && binary === ANTIGRAVITY_COMMAND ? await resolveHostAntigravity() : null
    const run = launchedProcess({ ...base, env }, selected ?? binary, args)
    const connectionKey = createHash('sha256').update(JSON.stringify({ profile, file: run.file, args: run.args, auth: auth.method, key: auth.apiKey ?? null, gcp: [auth.gcpProject, auth.gcpLocation] })).digest('hex')
    const tempRoot = base.user ? null : join(profile, ANTIGRAVITY_APP_DATA_DIR, 'tmp')
    return {
      file: run.file,
      args: [...run.args, ...directories.flatMap((path) => ['--add-dir', path])],
      env: run.env,
      connectionKey,
      workspaceKey: JSON.stringify([cwd, directories]),
      authMethod: auth.method,
      tempRoot,
      place: profile,
      waitForMcp: (startedAt, signal) => waitForAntigravityMcp(profile, startedAt, signal),
    }
  },
}

export function antigravitySignInUrl(output: string): string | null {
  for (const line of output.split('\n').slice(0, -1)) {
    const url = line.trim()
    if (/^https:\/\/accounts\.google\.com\/o\/oauth2\/[^\s]+$/.test(url) && url.length <= 16_384) return url
  }
  return null
}
