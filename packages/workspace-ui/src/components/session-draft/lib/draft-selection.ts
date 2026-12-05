import type { AgentId } from '@solus/contracts/types'
import type { SessionDraft } from '../../../contexts/workspace/session-draft.svelte'
import { alignRunProvider } from '../../../contexts/workspace/run-config'
import type { PickerSelection } from '../../pickers/lib/picker-selection'

export function draftModelSelection(
  draft: () => SessionDraft | null,
  defaultProvider: () => AgentId,
): PickerSelection {
  return {
    get provider() {
      const run = draft()?.run
      const fallbackProvider = defaultProvider()
      return run
        ? alignRunProvider(run, fallbackProvider).provider ?? fallbackProvider
        : fallbackProvider
    },
    set provider(next) {
      const current = draft()
      if (current) current.run.provider = next
    },
    get modelId() {
      return draft()?.run.modelConfig?.modelId ?? null
    },
    set modelId(next) {
      const current = draft()
      if (!current) return
      current.run.modelConfig = { ...current.run.modelConfig, modelId: next }
    },
    get reasoningEffort() {
      return draft()?.run.modelConfig?.reasoningEffort ?? 'high'
    },
    set reasoningEffort(next) {
      const current = draft()
      if (!current) return
      current.run.modelConfig = { ...current.run.modelConfig, reasoningEffort: next }
    },
    get fastMode() {
      return draft()?.run.modelConfig?.fastMode ?? false
    },
    set fastMode(next) {
      const current = draft()
      if (!current) return
      current.run.modelConfig = { ...current.run.modelConfig, fastMode: next }
    },
  }
}
