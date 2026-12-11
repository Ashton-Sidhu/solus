import type { AgentId, PermissionMode, ReasoningEffort } from '@solus/contracts/types'
import { KeyedListeners } from '../../lib/listeners'

export interface AutomationModelChoice {
  readonly provider: AgentId
  readonly model: string
  readonly reasoningEffort: ReasoningEffort
  readonly fastMode: boolean
  readonly prompt: string
  readonly permissions: PermissionMode
}

export interface AutomationModelDraft extends AutomationModelChoice {
  readonly hostId: string
  readonly cwd: string
  readonly organizationId: string | null
  readonly hasChanged: boolean
}

export class AutomationModelDrafts {
  private readonly drafts = new Map<string, AutomationModelDraft>()
  private readonly listeners = new KeyedListeners()

  read = (editorKey: string): AutomationModelDraft | null => this.drafts.get(editorKey) ?? null

  subscribe(editorKey: string, listener: () => void): () => void {
    return this.listeners.subscribe(editorKey, listener)
  }

  open(editorKey: string, draft: Omit<AutomationModelDraft, 'hasChanged'>): void {
    this.drafts.set(editorKey, { ...draft, hasChanged: false })
    this.listeners.notify(editorKey)
  }

  change(editorKey: string, patch: Partial<AutomationModelChoice>): void {
    const draft = this.drafts.get(editorKey)
    if (!draft) return
    this.drafts.set(editorKey, { ...draft, ...patch, hasChanged: true })
    this.listeners.notify(editorKey)
  }

  take(editorKey: string): AutomationModelDraft | null {
    const draft = this.drafts.get(editorKey)
    if (!draft?.hasChanged) return null
    this.drafts.set(editorKey, { ...draft, hasChanged: false })
    this.listeners.notify(editorKey)
    return draft
  }

  close(editorKey: string): void {
    if (this.drafts.delete(editorKey)) this.listeners.notify(editorKey)
  }
}
