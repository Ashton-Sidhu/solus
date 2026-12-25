import type { EditorId, IpcContext, TerminalAppId } from '@solus/contracts/types'
import { hostPathBaseName, isAbsoluteHostPath, trimTrailingSeparators } from '@solus/contracts/host-path'
import type { HostApi } from '@solus/client-core/host-api'
import { MAX_CLIPBOARD_FILE_BYTES, type LocalFileCopyAction } from '@solus/contracts/local-file-copy'
import { activeOrganizationId } from '@solus/client-core/host-catalog'
import { localApi } from '@solus/client-core/local-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { toAbsoluteFilePaths } from '../../../lib/changedFiles'
import { remoteEditorLink, type SshTarget } from '../../../lib/remote-editor-link'
import { canLaunchRemoteGuiEditor, openWorkspaceEditor, workspaceOpenState } from '../../../lib/workspace-open'
import { toasts } from '../../../lib/toasts'
import { downloadSignedFile } from '../../../lib/signed-file-download'

interface EditorOption { id: EditorId; name: string }

export type FileOpenRoute =
  | { kind: 'local'; editors: readonly EditorOption[] }
  | { kind: 'ssh'; target: SshTarget; editors: readonly EditorOption[]; canCopyFile: boolean }

export type FileOpenAction = Exclude<LocalFileCopyAction, 'clipboard'> | { editorId: EditorId }

interface FileOpenTarget {
  serverId: string
  cwd: string
  path: string
  isFolder?: boolean
  api: Pick<HostApi, 'openDesktopFile' | 'assetCreateUrl'>
  ctx: IpcContext
  fallbackTerminalId?: TerminalAppId
}

const COPY_TIMEOUT_MS = 30_000
const MAX_CONCURRENT_DOWNLOADS = 4
let downloading = 0

export function fileOpenRoute(serverId: string): FileOpenRoute | null {
  const host = hosts.get(serverId)
  const info = host.serverInfo
  if (info.state !== 'ready' || !host.me.may('host.use') || !host.me.may('host.files.read')) return null
  const state = workspaceOpenState(serverId)
  if (state.isLocal) {
    if (!host.hasDesktopHandlers || !host.me.may('host.local.window')) return null
    return { kind: 'local', editors: state.editors }
  }
  if (!state.sshTarget) return null
  if (!canLaunchRemoteGuiEditor() && !state.canOpenTerminal) return null
  return {
    kind: 'ssh',
    target: state.sshTarget,
    editors: state.editors,
    canCopyFile: !!localApi.showLocalFileCopy,
  }
}

export function fileOpenEditors(route: FileOpenRoute, path: string): readonly EditorOption[] {
  return route.kind === 'local' || remoteEditorLink('vscode', route.target, path) ? route.editors : []
}

export function fileOpenPath(route: FileOpenRoute, cwd: string, filePath: string, isFolder = false): string | null {
  const [path] = toAbsoluteFilePaths([filePath], cwd)
  if (!isAbsoluteHostPath(path)) return null
  const absolutePath = trimTrailingSeparators(path)
  if (route.kind === 'local' || (route.canCopyFile && !isFolder)) return absolutePath
  return fileOpenEditors(route, absolutePath).length ? absolutePath : null
}

export async function showLocalFileCopy(action: LocalFileCopyAction, target: Pick<FileOpenTarget, 'serverId' | 'ctx' | 'cwd' | 'api'>, path: string): Promise<void> {
  if (downloading >= MAX_CONCURRENT_DOWNLOADS) {
    toasts.error('Wait for a local copy to finish downloading.')
    return
  }
  downloading++
  const copying = action === 'clipboard'
  const progress = toasts.progress(copying ? 'Copying file…' : 'Downloading a temporary copy…')
  try {
    const connection = serverConnections.connectionFor(target.serverId)
    const organization = activeOrganizationId()
    const origin = serverConnections.httpOriginFor(target.serverId)
    if (!origin) throw new Error('The file host is disconnected.')
    const name = hostPathBaseName(path)
    const { relativeUrl } = await target.api.assetCreateUrl(target.ctx, { path, cwd: target.cwd, name, download: true })
    if (serverConnections.httpOriginFor(target.serverId) !== origin) throw new Error('The file host changed connection. Try again.')
    const data = await downloadSignedFile(relativeUrl, origin, AbortSignal.timeout(COPY_TIMEOUT_MS), copying ? MAX_CLIPBOARD_FILE_BYTES : undefined)
    if (serverConnections.connectionFor(target.serverId) !== connection || activeOrganizationId() !== organization) {
      throw new Error('The file host changed connection. Try again.')
    }
    const outcome = await localApi.showLocalFileCopy(name, data, action)
    if (outcome === 'unsafe') {
      progress.error('This file cannot open safely.', { description: 'Use Reveal local copy to see the temporary file.' })
    } else if (outcome === 'done') {
      if (copying) progress.success('File copied', { description: name })
      else progress.success(action === 'open' ? 'Temporary copy opened' : 'Temporary copy revealed')
    } else {
      progress.error(copying ? 'Could not copy file' : 'The desktop could not show the temporary copy.')
    }
  } catch (error) {
    progress.error('Could not prepare a local copy', { description: error instanceof Error ? error.message : undefined })
  } finally {
    downloading--
  }
}

export async function openFileAction(action: FileOpenAction, target: FileOpenTarget): Promise<void> {
  const route = fileOpenRoute(target.serverId)
  if (!route) return
  const path = fileOpenPath(route, target.cwd, target.path, target.isFolder)
  if (!path) return
  try {
    let opened: boolean
    if (action === 'open' || action === 'reveal') {
      if (route.kind === 'ssh') {
        if (route.canCopyFile && !target.isFolder) await showLocalFileCopy(action, target, path)
        return
      }
      opened = await target.api.openDesktopFile(path, action)
    } else {
      if (!route.editors.some((editor) => editor.id === action.editorId)) return
      opened = await openWorkspaceEditor({
        serverId: target.serverId,
        editorId: action.editorId,
        filePaths: [path],
        cwd: target.cwd,
        isFolder: !!target.isFolder,
        fallbackTerminalId: target.fallbackTerminalId,
      })
    }
    if (opened) return
  } catch {
  }
  toasts.error(action === 'reveal' ? 'Could not reveal this path' : 'Could not open this path')
}
