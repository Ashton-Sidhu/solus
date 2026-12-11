import { UnsavedDrafts } from '../../../code-editor/lib/unsaved-drafts.svelte'
import type { PromptDraft } from './prompt-entries'

export const unsavedPrompts = new UnsavedDrafts<PromptDraft>()
