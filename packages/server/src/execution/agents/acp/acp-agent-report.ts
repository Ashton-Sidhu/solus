import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { MODEL_PROFILES, reasoningEffortSchema, type AgentId, type AgentSlashCommand, type ModelProfile, type ReasoningEffort } from '@solus/contracts/types'
import { createLogger } from '../../../logger'
import type { AcpSessionSetupResult } from './acp-protocol'

const log = createLogger('AcpAgentReport', 'acp-agent-report.ts')

export interface ReportedModel {
  id: string
  label: string
  reasoningLevels?: ReasoningEffort[]
}

const reportSchema = z.object({
  commands: z.array(z.object({ name: z.string(), description: z.string(), argumentHint: z.string().optional() })).catch([]),
  models: z.array(z.object({ id: z.string(), label: z.string(), reasoningLevels: z.array(reasoningEffortSchema).optional() })).catch([]),
})

const selectOptionSchema = z.object({ value: z.string(), name: z.string().optional() })
const optionGroupSchema = z.object({ options: z.array(selectOptionSchema) })

const FALLBACK_CONTEXT_WINDOW = 1_000_000

export function modelsOffered(setup: Pick<AcpSessionSetupResult, 'configOptions' | 'models'>): ReportedModel[] {
  const option = setup.configOptions?.find((candidate) => candidate.id === 'model')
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

export class AcpAgentReport {
  private report: z.infer<typeof reportSchema>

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

  keepCommands(commands: AgentSlashCommand[]): void {
    if (JSON.stringify(commands) === JSON.stringify(this.report.commands)) return
    this.report.commands = commands
    this.write()
  }

  reasoningLevelsOf(modelId: string): ReasoningEffort[] | undefined {
    return this.report.models.find((model) => model.id === modelId)?.reasoningLevels
  }

  keepModels(models: ReportedModel[]): boolean {
    if (models.length === 0 || JSON.stringify(models) === JSON.stringify(this.report.models)) return false
    this.report.models = models
    this.write()
    return true
  }

  offeredModels(): Array<{ id: string; profile: ModelProfile }> {
    const listed = MODEL_PROFILES[this.agentId] ?? {}
    const fallback = Object.values(listed).find((profile) => profile.isDefault)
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

  private write(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify(this.report))
    } catch (error) {
      log.warn('acp_report_write_failed', { provider: this.agentId, error: error instanceof Error ? error.message : String(error) })
    }
  }
}
