import type { BrowserPageDialog } from '@solus/contracts/browser-types'

export interface BrowserDialogChoices {
  title: string
  message: string
  accept: string
  dismiss: string | null
}

export function browserDialogChoices(dialog: BrowserPageDialog): BrowserDialogChoices {
  if (dialog.type === 'beforeunload') {
    return { title: 'Leave this page?', message: 'Changes you made may not be saved.', accept: 'Leave', dismiss: 'Stay' }
  }
  return {
    title: 'The page says',
    message: dialog.message,
    accept: 'OK',
    dismiss: dialog.type === 'alert' ? null : 'Cancel',
  }
}

export function downloadSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`
}
