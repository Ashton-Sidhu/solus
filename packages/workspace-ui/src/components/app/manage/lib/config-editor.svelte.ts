import type { AppConfigState } from '@solus/contracts/apps'
import { appsStore } from '../../../../contexts/apps/apps.store.svelte'
import { toasts } from '../../../../lib/toasts'
import { analyzeConfigDocument, configDocumentText, type ConfigAnalysis } from './config-document'

export class ConfigEditor {
  draft = $state<string | null>(null)
  isSaving = $state(false)

  constructor(private readonly target: () => { serverId: string; appId: string; config: readonly AppConfigState[] }) {}

  get savedText(): string {
    return configDocumentText(this.target().config)
  }

  get text(): string {
    return this.draft ?? this.savedText
  }

  get isEdited(): boolean {
    return this.draft !== null && this.draft !== this.savedText
  }

  get analysis(): ConfigAnalysis {
    return analyzeConfigDocument(this.text, this.target().config)
  }

  get canSave(): boolean {
    const analysis = this.analysis
    return !this.isSaving && analysis.problems.length === 0 && analysis.changes.length > 0
  }

  edit(text: string): void {
    this.draft = text === this.savedText ? null : text
  }

  discard(): void {
    this.draft = null
  }

  resetAll(): void {
    this.edit(configDocumentText(this.target().config, 'default'))
  }

  async save(): Promise<boolean> {
    if (!this.canSave) return false
    const { serverId, appId } = this.target()
    const changes = this.analysis.changes
    this.isSaving = true
    try {
      for (const change of changes) await appsStore.setConfig(serverId, appId, change.field.name, change.value)
      this.draft = null
      return true
    } catch (error) {
      toasts.error('The config was not saved', { description: error instanceof Error ? error.message : String(error) })
      return false
    } finally {
      this.isSaving = false
    }
  }
}
