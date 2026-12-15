export type KeyCombo = {
  code: string
  alt?: boolean
  shift?: boolean
  meta?: boolean
  ctrl?: boolean
  mod?: boolean
}

export type Scope =
  | 'global'
  | 'conversation'
  | 'composer'
  | 'list-filters'
  | 'diff-panel'
  | 'file-editor'
  | 'files-pane'
  | 'plan-modal'
  | 'document-modal'
  | 'workspace'
  | 'automations'
  | 'insights'
  | 'tasks'
  | 'prs'
  | 'notifications'
  | 'pr-review'
  | 'plan-action-bar'
  | 'attachment-preview'
  | 'artifact'
  | 'command-palette'
  | 'task-picker'
  | 'project-search'
  | 'go-to-file'
  | 'settings-dialog'
  | 'browser-pane'
  | 'app-surface'
  | 'onboarding'
  | 'modal-dialog'

export type BindingDef = {
  combo: KeyCombo | null
  web?: KeyCombo | null
  nonMac?: KeyCombo | null
  aliases?: KeyCombo[]
  repeatable?: boolean
  reserved?: boolean
  scope: Scope
  label: string
  group: string
}

export type Handler = () => void | Promise<void>

export type RegisterOptions = {
  enabled?: () => boolean
}
