import { Circle, Square } from '@lucide/svelte'
import type { BrowserEvidenceTarget, BrowserRecordingResult } from '@solus/contracts/browser-types'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { browserCaptureAttachAction, browserCaptureSession } from './capture-attachment'
import { browserStore, type BrowserPageEntry } from '../../../contexts/browser/browser.store.svelte'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { comboHint } from '../../../lib/keybindings/manifest'
import { toasts } from '../../../lib/toasts'
import type { Command } from '../../command-palette/lib/commands'
import { recordingClock, recordingStopNote } from './recording'

function failed(action: string): (error: Error) => void {
  return (error) => void toasts.error(action, { description: error.message })
}

export function startPageRecording(entry: BrowserPageEntry, workspace: WorkspaceContext): void {
  const sessionId = browserCaptureSession(workspace, entry.serverId)
  void browserStore
    .startRecording(entry.serverId, entry.page.browserPageId, sessionId)
    .catch(failed("Couldn't start recording"))
}

export function stopPageRecording(entry: BrowserPageEntry, attach?: BrowserEvidenceTarget): void {
  void browserStore
    .stopRecording(entry.serverId, entry.page.browserPageId, attach)
    .catch(failed("Couldn't save the recording"))
}

export function togglePageRecording(entry: BrowserPageEntry, workspace: WorkspaceContext): void {
  if (entry.page.recording) stopPageRecording(entry)
  else if (hosts.get(entry.serverId)?.supports('browserRecording') && !entry.page.devToolsOpen) {
    startPageRecording(entry, workspace)
  }
}

/** Offer the same saved recording action after a manual stop or a limit. */
export function deliverRecording(workspace: WorkspaceContext, serverId: string, result: BrowserRecordingResult): void {
  const action = browserCaptureAttachAction(workspace, serverId, result.recording)
  const description = [recordingClock(result.recording.durationMs), recordingStopNote(result.recording)]
    .filter(Boolean)
    .join(' · ')
  if (result.attachError) {
    toasts.error('Recording saved. Filing failed.', { description: result.attachError, action })
    return
  }
  toasts.success(result.attachedTo ? `Recording saved on ${result.attachedTo}` : 'Recording saved', {
    description,
    action,
  })
}

/** "Start recording" or "Stop recording" for the page the browser pane shows.
 *  Absent while no page is open, or when the host cannot record and nothing
 *  is recording. */
export function browserRecordingCommands(workspace: WorkspaceContext): Command[] {
  const entry = browserStore.activeEntry
  if (!entry) return []
  const hint = comboHint('browser-pane.toggle-recording')
  if (entry.page.recording) {
    return [{
      id: 'browser-stop-recording',
      label: 'Stop recording',
      group: 'Browser',
      icon: Square,
      hint,
      keywords: ['browser', 'record', 'video', 'screen', 'stop', 'save'],
      run: () => stopPageRecording(entry),
    }]
  }
  if (!hosts.get(entry.serverId)?.supports('browserRecording') || entry.page.devToolsOpen) return []
  return [{
    id: 'browser-start-recording',
    label: 'Start recording',
    group: 'Browser',
    icon: Circle,
    hint,
    keywords: ['browser', 'record', 'video', 'screen', 'capture'],
    run: () => startPageRecording(entry, workspace),
  }]
}
