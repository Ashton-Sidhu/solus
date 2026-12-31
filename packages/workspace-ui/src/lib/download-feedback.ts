import type { SaveOutcome } from './signed-file-download'
import { toasts } from './toasts'

interface DownloadReport {
  outcome: SaveOutcome
  name: string
  /** Says which files the download lacks. */
  missing?: string
}

const MISSING_FILES_TOAST_MS = 15_000

export async function reportDownload(message: string, download: () => Promise<DownloadReport>, fallbackName = ''): Promise<void> {
  const progress = toasts.progress(message)
  try {
    const { outcome, name, missing } = await download()
    if (outcome === 'cancelled') return progress.dismiss()
    const title = outcome === 'saved' ? 'File saved' : 'Download started'
    if (missing) progress.info(`${title} without some files`, { description: missing, duration: MISSING_FILES_TOAST_MS })
    else progress.success(title, { description: name || undefined })
  } catch (error) {
    progress.error('Could not download file', { description: error instanceof Error ? error.message : fallbackName || undefined })
  }
}

export function downloadWithFeedback(name: string, download: () => Promise<SaveOutcome>): Promise<void> {
  return reportDownload('Downloading file…', async () => ({ outcome: await download(), name }), name)
}
