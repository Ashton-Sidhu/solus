import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { MODEL_PROFILES, builtInModelFor, reasoningEffortSchema, type AgentId, type AgentSlashCommand, type ModelProfile, type ReasoningEffort } from '@solus/contracts/types'
import { createLogger } from '../../../logger'
import { userKey } from '@solus/contracts/user'
import type { TurnSeat } from '../../seats/seat-manager'
import type { AcpConfigOption, AcpSessionSetupResult } from './acp-protocol'

const log = createLogger('AcpAgentReport', 'acp-agent-report.ts')

export interface ReportedModel {
  id: string
  label: string
  reasoningLevels?: ReasoningEffort[]
}

const reportSchema = z.object({
  audioInput: z.boolean().optional(),
  commands: z.array(z.object({ name: z.string(), description: z.string(), argumentHint: z.string().optional() })).catch([]),
  models: z.array(z.object({ id: z.string(), label: z.string(), reasoningLevels: z.array(reasoningEffortSchema).optional() })).catch([]),
})

const selectOptionSchema = z.object({ value: z.string(), name: z.string().optional() })
const optionGroupSchema = z.object({ options: z.array(selectOptionSchema) })

const FALLBACK_CONTEXT_WINDOW = 1_000_000
const HOST_CATALOG = 'host'

export function modelOptionOf(options: AcpConfigOption[] | null | undefined): AcpConfigOption | undefined {
  return options?.find((option) => option.id === 'model') ?? options?.find((option) => option.category === 'model')
}

export function modelsOffered(setup: Pick<AcpSessionSetupResult, 'configOptions' | 'models'>): ReportedModel[] {
  const option = modelOptionOf(setup.configOptions)
  const variants = setup.models?.availableModels.map((model) => model.modelId)
  return (option?.options ?? []).flatMap((entry) => {
    const one = selectOptionSchema.safeParse(entry)
    const entries = one.success ? [one.data] : optionGroupSchema.safeParse(entry).data?.options ?? []
    return entries.map((choice): ReportedModel => {
      const model: ReportedModel = { id: choice.value, label: choice.name?.trim() || choice.value }
      if (variants) model.reasoningLevels = reasoningEffortSchema.options.filter((effort) => variants.includes(`${choice.value}-${effort}`))
      return model
    })
  })
}

export function splitEffortSuffix(modelId: string, knownModelIds: Iterable<string>): { modelId: string; effort: ReasoningEffort } | null {
  const known = new Set(knownModelIds)
  for (const effort of reasoningEffortSchema.options) {
    const base = modelId.endsWith(`-${effort}`) ? modelId.slice(0, -effort.length - 1) : null
    if (base && known.has(base)) return { modelId: base, effort }
  }
  return null
}

export function catalogKeyOf(seat: TurnSeat | undefined): string {
  return seat?.seat.kind === 'user' ? `${userKey(seat.seat.userId)}\u0000${seat.home}` : HOST_CATALOG
}

export class AcpAgentReport {
  private report: z.infer<typeof reportSchema>
  private failure: string | null = null

  constructor(private readonly agentId: AgentId, private readonly file: string) {
    this.report = AcpAgentReport.read(file)
  }

  private static read(file: string): z.infer<typeof reportSchema> {
    try {
      return reportSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      return { commands: [], models: [] }
    }
  }

  get commands(): AgentSlashCommand[] {
    return this.report.commands
  }

  get refreshError(): string | null {
    return this.failure
  }

  keepCommands(commands: AgentSlashCommand[]): void {
    if (JSON.stringify(commands) === JSON.stringify(this.report.commands)) return
    this.report.commands = commands
    this.write()
  }

  reasoningLevelsOf(modelId: string): ReasoningEffort[] | undefined {
    return this.report.models.find((model) => model.id === modelId)?.reasoningLevels
  }

  catalogModelOf(executedModelId: string): string {
    if (this.report.models.some((model) => model.id === executedModelId)) return executedModelId
    return splitEffortSuffix(executedModelId, this.report.models.map((model) => model.id))?.modelId ?? executedModelId
  }

  get audioInput(): boolean {
    return this.report.audioInput === true
  }

  keepModels(models: ReportedModel[], audioInput = this.audioInput): boolean {
    if (models.length > 0) this.failure = null
    if (audioInput === this.audioInput && (!models.length || JSON.stringify(models) === JSON.stringify(this.report.models))) return false
    this.report.audioInput = audioInput
    if (models.length) this.report.models = models
    this.write()
    return true
  }

  refreshFailed(message: string): boolean {
    if (this.failure === message) return false
    this.failure = message
    return true
  }

  offeredModels(): Array<{ id: string; profile: ModelProfile }> {
    const listed = MODEL_PROFILES[this.agentId] ?? {}
    const fallback = listed[builtInModelFor(this.agentId)]
    return this.report.models.map((model) => {
      const published = listed[model.id]
      const profile: ModelProfile = published ? { ...published } : {
        label: model.label,
        reasoningLevels: [],
        defaultReasoningEffort: 'medium',
        supportsFastMode: false,
        contextWindows: [fallback?.defaultContextWindow ?? FALLBACK_CONTEXT_WINDOW],
        defaultContextWindow: fallback?.defaultContextWindow ?? FALLBACK_CONTEXT_WINDOW,
      }
      const levels = model.reasoningLevels
      if (levels?.length) {
        profile.reasoningLevels = levels
        if (!levels.includes(profile.defaultReasoningEffort)) profile.defaultReasoningEffort = levels.includes('medium') ? 'medium' : levels[0]!
      }
      return { id: model.id, profile }
    })
  }

  remove(): void {
    this.report = { commands: [], models: [] }
    this.failure = null
    rmSync(this.file, { force: true })
  }

  private write(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.report))
    } catch (error) {
      log.warn('acp_report_write_failed', { provider: this.agentId, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export class AcpAgentReports {
  private readonly reports = new Map<string, AcpAgentReport>()

  constructor(private readonly agentId: AgentId, private readonly directory: string) {}

  get host(): AcpAgentReport {
    return this.forSeat(undefined)
  }

  forSeat(seat: TurnSeat | undefined): AcpAgentReport {
    const key = catalogKeyOf(seat)
    let report = this.reports.get(key)
    if (!report) {
      report = new AcpAgentReport(this.agentId, this.fileOf(key))
      this.reports.set(key, report)
    }
    return report
  }

  forget(seat: TurnSeat): boolean {
    const key = catalogKeyOf(seat)
    if (key === HOST_CATALOG) return false
    this.forSeat(seat).remove()
    this.reports.delete(key)
    return true
  }

  private fileOf(key: string): string {
    if (key === HOST_CATALOG) return join(this.directory, `.${this.agentId}-report.json`)
    const id = createHash('sha256').update(key).digest('hex').slice(0, 32)
    return join(this.directory, `.${this.agentId}-reports`, `${id}.json`)
  }
}
