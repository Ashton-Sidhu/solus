import type { VoiceModelStatus } from '@solus/contracts/types'

export interface VoiceModelToast {
  message: string
  description?: string
  variant: 'info' | 'error'
  canRetry: boolean
}

export function voiceModelToast(state: VoiceModelStatus['state'] | null): VoiceModelToast | null {
  switch (state) {
    case 'downloading':
      return { message: 'Downloading voice model', description: 'You can keep typing.', variant: 'info', canRetry: false }
    case 'installing':
      return { message: 'Installing voice model', description: 'You can keep typing.', variant: 'info', canRetry: false }
    case 'error':
      return { message: 'Voice model download failed', variant: 'error', canRetry: true }
    default:
      return null
  }
}
