export interface BrowserRuntimeStatus {
  phase: 'builtin' | 'ready' | 'missing' | 'installing' | 'failed' | 'unsupported'
  message: string
  manualCommand?: string
}
