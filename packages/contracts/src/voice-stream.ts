import { z } from 'zod'


export const VOICE_WARM_RENEW_MS = 30_000
export const VOICE_WARM_LEASE_MS = 3 * VOICE_WARM_RENEW_MS
export const voiceWarmRequestSchema = z.object({ keepWarm: z.boolean() })
export type VoiceWarmRequest = z.infer<typeof voiceWarmRequestSchema>

export interface VoiceTranscript {
  error: string | null
  transcript: string | null
}

export interface VoicePartial {
  stable: string
  tentative: string
}

export const voiceStreamIdSchema = z.object({ streamId: z.string().uuid() })
export const voiceStreamFeedSchema = voiceStreamIdSchema.extend({
  samples: z.array(z.number().finite().min(-1).max(1)).min(1).max(16_000),
})
export type VoiceStreamRequest = z.infer<typeof voiceStreamIdSchema>
export type VoiceStreamFeedRequest = z.infer<typeof voiceStreamFeedSchema>
