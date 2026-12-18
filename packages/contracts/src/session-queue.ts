import { reasoningEffortSchema } from './reasoning-effort'
import { z } from 'zod'
import type { AgentId, Attachment, ModelConfig, PromptOptions, QueuedPromptSnapshot } from './types'
import { agentIdSchema } from './types'

export interface QueueAttachment extends Pick<Attachment, 'id' | 'type' | 'name' | 'mimeType' | 'size'> {
  hostPath?: string
  dataUrl?: string
  context?: string
}

export const queuedComposerSchema = z.object({
  text: z.string().max(1_000_000),
  contextJson: z.string().max(16_000_128),
})
export type QueuedComposer = z.infer<typeof queuedComposerSchema>

export interface QueueEntryDetails {
  provider?: AgentId
  modelConfig?: ModelConfig
  revision?: number
  held?: boolean
  error?: string
  attachments?: QueueAttachment[]
  composer?: QueuedComposer
}

export interface QueuedModelSelection {
  provider: AgentId
  modelConfig: ModelConfig
}

export type SessionQueueMutation =
  | { kind: 'edit'; queueId: string; revision: number; text: string; selection?: QueuedModelSelection; attachmentContext?: string; composer?: QueuedComposer | null; attachments?: QueueAttachment[]; images?: PromptOptions['imageAttachments']; imageRefs?: PromptOptions['imageAttachmentRefs'] }
  | { kind: 'remove' | 'steer'; queueId: string; revision: number }
  | { kind: 'move'; queueId: string; revision: number; beforeQueueId: string | null }
  | { kind: 'resume' }

export function canEditQueuedPrompt({ suggestedBy, sender }: Pick<PromptOptions, 'suggestedBy' | 'sender'>): boolean {
  return !suggestedBy && sender?.kind !== 'service'
}

export interface SessionQueueSnapshot { held: boolean; entries: QueuedPromptSnapshot[] }

export const queueAttachmentSchema: z.ZodType<QueueAttachment> = z.object({
  id: z.string(), type: z.enum(['image', 'file', 'design-selection']), name: z.string(),
  hostPath: z.string().min(1).optional(), dataUrl: z.string().optional(), mimeType: z.string().optional(), size: z.number().nonnegative().optional(),
  context: z.string().optional(),
}).refine((attachment) => !!attachment.hostPath || attachment.type === 'image' && !!attachment.dataUrl, 'An attachment needs a host path or image data.')

const modelConfigSchema: z.ZodType<ModelConfig> = z.object({
  modelId: z.string().nullable(), reasoningEffort: reasoningEffortSchema,
  contextWindow: z.number().int().positive().nullable(), fastMode: z.boolean(),
})
const revision = { queueId: z.string().min(1), revision: z.number().int().nonnegative() }
export const sessionQueueMutationSchema: z.ZodType<SessionQueueMutation> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('edit'), ...revision, text: z.string().min(1), attachmentContext: z.string().optional(),
    selection: z.object({ provider: agentIdSchema, modelConfig: modelConfigSchema }).optional(),
    attachments: z.array(queueAttachmentSchema).optional(),
    composer: queuedComposerSchema.nullish(),
    images: z.array(z.object({ mimeType: z.string(), dataUrl: z.string() })).optional(),
    imageRefs: z.array(z.object({ mimeType: z.string(), hostPath: z.string(), name: z.string().optional(), width: z.number().int().positive().optional(), height: z.number().int().positive().optional() })).optional(),
  }),
  z.object({ kind: z.enum(['remove', 'steer']), ...revision }),
  z.object({ kind: z.literal('move'), ...revision, beforeQueueId: z.string().nullable() }),
  z.object({ kind: z.literal('resume') }),
])
