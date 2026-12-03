import { voiceStreamIdSchema, voiceStreamFeedSchema, voiceWarmRequestSchema } from '@solus/contracts/voice-stream'
import { dialog, shell } from 'electron'
import { takeDesktopScreenshot } from '../../capture/screenshot'
import type { BrowserWindow, OpenDialogOptions } from 'electron'
import { z } from 'zod'
import { join, dirname, isAbsolute } from 'path'
import { existsSync, writeFileSync, statSync } from 'fs'
import { appendFile, mkdir, stat } from 'fs/promises'
import { tmpdir } from 'os'
import type { DetectedEditor } from '@solus/contracts/types'
import { agentIdSchema, EDITOR_IDS, TERMINAL_APP_IDS } from '@solus/contracts/types'
import { MAX_VOICE_WAV_BYTES } from '@solus/contracts/voice-audio'
import { IMAGE_FILE_EXTENSIONS, VIDEO_FILE_EXTENSIONS } from '@solus/contracts/media-types'
import { localEditorFileUrl, remoteEditorFileUrl } from '@solus/contracts/local-editor-links'
import { voiceTranscriptionOptionsSchema } from '@solus/contracts/voice-dictionary'
import { transcribeAudio, warmTranscription, startVoiceStream, feedVoiceStream, finishVoiceStream, cancelVoiceStream } from '@solus/desktop-main/transcription'
import { readWav } from '@solus/server/transcription/wav'
import { getVoiceModelStatus, retryParakeetModel } from '@solus/server/model-downloader'
import { desktopPlatform } from '@solus/desktop-main/platform/desktop-platform'
import { EDITOR_APPS, editorApp } from '@solus/desktop-main/editor-apps'
import {
  agentTerminalArgv,
  isValidRemotePath,
  localShellCommand,
  remoteDirName,
  remoteEditorFolderArgs,
  remoteExecCommand,
  remoteShellCommand,
  resolveRemoteSshTarget,
  sshTerminalCommand,
  type ForwardedHostLookup,
} from '@solus/desktop-main/remote-workspace-ssh'
import { warmCliPath } from '@solus/server/cli-env'
import { createLogger } from '@solus/server/logger'
import { solusDir, resolveHomePath } from '@solus/server/platform/paths'
import type { SolusServer } from '@solus/server/transport/server'
import { filePathsToAttachments, folderPathAttachment } from '@solus/server/transport/attachment-utils'
import { allowClientAttachmentReads } from '@solus/desktop-main/client-attachment-read'

const log = createLogger('main', 'file-handlers')
const { terminal } = desktopPlatform
const desktopFileActionSchema = z.tuple([z.string().refine(isAbsolute), z.enum(['open', 'reveal'])])
const workspaceTargetRequestSchema = z.object({
  location: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('local') }),
    z.object({
      kind: z.literal('remote'),
      installationId: z.string().min(1),
      os: z.enum(['macos', 'linux', 'windows']).optional(),
      fallbackSshTarget: z.object({
        host: z.string().min(1),
        user: z.string().min(1).optional(),
        port: z.number().int().min(1).max(65535).optional(),
      }).optional(),
    }),
  ]),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('terminal'), cwd: z.string(), sessionId: z.string().optional() }),
    z.object({
      kind: z.literal('agent-session'),
      cwd: z.string(),
      agentId: agentIdSchema,
      agentSessionId: z.string().nullable(),
      sessionId: z.string().optional(),
    }),
    z.object({
      kind: z.literal('editor'),
      editorId: z.enum(EDITOR_IDS),
      filePaths: z.array(z.string()).min(1),
      cwd: z.string().optional(),
    }),
  ]),
  fallbackTerminalId: z.enum(TERMINAL_APP_IDS).nullable().optional(),
})

export interface FileDeps {
  /** The desktop workspace window used by dialogs and screenshots. */
  getWorkspaceWindow(): BrowserWindow | null
  hideAppWindow(): void
  /** Used by takeScreenshot to restore + focus the window after capturing. */
  showAndFocusWorkspaceWindow(): void
  bumpScreenshotCounter(): number
  bumpPasteCounter(): number
  /** Whether a capture can run now. Asks macOS for Screen Recording on first use. */
  ensureScreenCaptureAccess(): Promise<boolean>
  /** Saved SSH forwards on this host, so remote terminal launches keep custom ports and keys. */
  forwardedHosts?: ForwardedHostLookup
}

const IS_DEV_MODE = Boolean(process.env.ELECTRON_RENDERER_URL)
const VOICE_TRANSCRIPTIONS_CSV = join(solusDir(), 'voice-transcriptions.csv')
const VOICE_TRANSCRIPTIONS_CSV_HEADER = [
  'session_index',
  'first_started_at',
  'started_at',
  'listening_ms',
  'transcribe_ms',
  'prompt',
  'prompt_chars',
  'prompt_words',
  'total_listening_ms',
  'success',
].join(',') + '\n'

function csvCell(value: string | number | boolean | null | undefined): string {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function writeDataUrlToTmp(dataUrl: string, namePrefix: string): { mimeType: string; ext: string; buf: Buffer; filePath: string } | null {
  const match = dataUrl.match(/^data:(image\/(\w+));base64,(.+)$/)
  if (!match) return null
  const [, mimeType, ext, base64Data] = match
  const buf = Buffer.from(base64Data, 'base64')
  const filePath = join(tmpdir(), `${namePrefix}-${Date.now()}.${ext}`)
  writeFileSync(filePath, buf)
  return { mimeType, ext, buf, filePath }
}

export function registerFileHandlers(server: SolusServer, deps: FileDeps): void {
  server.register('saveFileDialog', async (args) => {
    const [defaultName, content] = args
    const win = deps.getWorkspaceWindow()
    if (!win) return null
    const result = await dialog.showSaveDialog(win, { defaultPath: defaultName })
    if (result.canceled || !result.filePath) return null
    writeFileSync(result.filePath, content, 'utf8')
    return result.filePath
  })

  server.register('openExternal', async (args) => {
    const [url, options] = args
    try {
      // A web page, or a file link of a local editor such as vscode://file/...
      const target = /^https?:\/\//i.test(url) ? url : localEditorFileUrl(url) ?? remoteEditorFileUrl(url)
      if (!target) return false
      await shell.openExternal(target)
      if (options?.hideAppAfterOpen) deps.hideAppWindow()
      return true
    } catch {
      return false
    }
  })

  server.register('openDesktopFile', async (args) => {
    const request = desktopFileActionSchema.safeParse(args)
    if (!request.success) return false
    const [path, action] = request.data
    if (action === 'open') return (await shell.openPath(path)) === ''
    if (!await stat(path).catch(() => null)) return false
    shell.showItemInFolder(path)
    return true
  })

  server.register('attachFiles', async () => {
    const win = deps.getWorkspaceWindow()
    if (!win) return null
    const options: OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'All Files', extensions: ['*'] },
        { name: 'Images', extensions: [...IMAGE_FILE_EXTENSIONS] },
        { name: 'Videos', extensions: [...VIDEO_FILE_EXTENSIONS] },
        { name: 'Code', extensions: ['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'md', 'json', 'yaml', 'toml'] },
      ],
    }
    const result = await dialog.showOpenDialog(win, options)
    if (result.canceled || result.filePaths.length === 0) return null
    const attachments = await filePathsToAttachments(result.filePaths)
    allowClientAttachmentReads(attachments.map((attachment) => attachment.path))
    return attachments
  })

  server.register('pickAttachmentFolder', async ([initialDirectory]) => {
    const win = deps.getWorkspaceWindow()
    if (!win) return null
    const request = z.string().safeParse(initialDirectory)
    const directory = request.success ? resolveHomePath(request.data) : ''
    const defaultPath = isAbsolute(directory) && (await stat(directory).catch(() => null))?.isDirectory()
      ? directory
      : undefined
    const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath })
    const path = result.filePaths[0]
    if (result.canceled || !path || !(await stat(path).catch(() => null))?.isDirectory()) return null
    return folderPathAttachment(path)
  })

  server.register('attachFilePaths', async (args) => {
    const [filePaths] = args
    if (!filePaths || filePaths.length === 0) return null
    return filePathsToAttachments(filePaths)
  })

  let takingScreenshot = false
  server.register('takeScreenshot', async () => {
    if (takingScreenshot) throw new Error('A screenshot request is already open.')
    const win = deps.getWorkspaceWindow()
    if (!win) return null
    if (!(await deps.ensureScreenCaptureAccess())) return null

    if (takingScreenshot) throw new Error('A screenshot request is already open.')
    takingScreenshot = true
    const controller = new AbortController()
    const abort = () => controller.abort()
    win.once('closed', abort)
    try {
      win.hide()
      await new Promise((r) => setTimeout(r, 300))
      return await takeDesktopScreenshot(`screenshot ${deps.bumpScreenshotCounter()}.png`, controller.signal)
    } finally {
      takingScreenshot = false
      win.removeListener('closed', abort)
      deps.showAndFocusWorkspaceWindow()
    }
  })

  server.register('pasteImage', async (args) => {
    const [dataUrl] = args
    try {
      const saved = writeDataUrlToTmp(dataUrl, 'solus-paste')
      if (!saved) return null
      const idx = deps.bumpPasteCounter()
      return {
        id: crypto.randomUUID(),
        type: 'image',
        name: `pasted image ${idx}.${saved.ext}`,
        path: saved.filePath,
        mimeType: saved.mimeType,
        dataUrl,
        size: saved.buf.length,
      }
    } catch {
      return null
    }
  })

  server.register('transcribeAudio', (args) => {
    const [audio, request] = args
    const options = voiceTranscriptionOptionsSchema.optional().parse(request)
    if (audio instanceof Float32Array) return transcribeAudio(audio, options)
    const maxBase64Chars = Math.ceil(MAX_VOICE_WAV_BYTES / 3) * 4
    if (audio.length > maxBase64Chars) {
      return { error: 'Voice recording exceeds the 60 minute limit', transcript: null }
    }
    return transcribeAudio(readWav(Buffer.from(audio, 'base64')), options)
  })

  server.register('voiceStreamStart', async ([request], ctx) => {
    const contents = deps.getWorkspaceWindow()?.webContents
    const streamId = await startVoiceStream(ctx.clientId, () => {
      if (contents && !contents.isDestroyed()) contents.setBackgroundThrottling(true)
    }, voiceTranscriptionOptionsSchema.optional().parse(request))
    // An active capture must keep consuming worklet packets while minimized.
    if (contents && !contents.isDestroyed()) contents.setBackgroundThrottling(false)
    return { streamId }
  })
  server.register('voiceStreamFeed', async ([request], ctx) => {
    const { streamId, samples } = voiceStreamFeedSchema.parse(request)
    return feedVoiceStream(ctx.clientId, streamId, Float32Array.from(samples))
  })
  server.register('voiceStreamFinish', ([request], ctx) =>
    finishVoiceStream(ctx.clientId, voiceStreamIdSchema.parse(request).streamId))
  server.register('voiceStreamCancel', ([request], ctx) => {
    cancelVoiceStream(ctx.clientId, voiceStreamIdSchema.parse(request).streamId)
  })
  server.register('warmTranscription', ([request], ctx) =>
    warmTranscription(ctx.clientId, voiceWarmRequestSchema.optional().parse(request)))

  server.register('voiceModelStatus', () => getVoiceModelStatus())

  server.register('voiceModelRetry', async () => {
    try {
      await retryParakeetModel()
    } catch {}
    return getVoiceModelStatus()
  })

  server.register('logVoiceTranscription', async (args) => {
    if (!IS_DEV_MODE) return

    const [row] = args
    try {
      const values = [
        row.sessionIndex,
        row.firstStartedAt,
        row.startedAt,
        row.listeningMs,
        row.transcribeMs,
        row.prompt,
        row.promptChars,
        row.promptWords,
        row.totalListeningMs,
        row.success,
      ].map(csvCell).join(',')

      await mkdir(dirname(VOICE_TRANSCRIPTIONS_CSV), { recursive: true })
      let prefix = ''
      try {
        const existing = await stat(VOICE_TRANSCRIPTIONS_CSV)
        if (existing.size === 0) prefix = VOICE_TRANSCRIPTIONS_CSV_HEADER
      } catch {
        prefix = VOICE_TRANSCRIPTIONS_CSV_HEADER
      }
      await appendFile(VOICE_TRANSCRIPTIONS_CSV, `${prefix}${values}\n`, 'utf8')
    } catch (err) {
      log.warn('voice_transcription_csv_write_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  })

  async function launchAndMaybeHide(
    command: string,
    fallbackTerminalId: z.infer<typeof workspaceTargetRequestSchema>['fallbackTerminalId'],
    options: { cwd?: string; sessionId?: string } = {},
  ): Promise<boolean> {
    const launched = await terminal.launch({
      command,
      fallbackTerminalId: fallbackTerminalId ?? 'default-terminal',
      cwd: options.cwd,
      sessionId: options.sessionId,
    })
    if (launched && terminal.hidesAppAfterLaunch) deps.hideAppWindow()
    return launched
  }

  async function openLocalWorkspaceTarget(
    action: z.infer<typeof workspaceTargetRequestSchema>['action'],
    fallbackTerminalId: z.infer<typeof workspaceTargetRequestSchema>['fallbackTerminalId'],
  ): Promise<boolean> {
    if (action.kind === 'terminal') {
      const targetPath = resolveHomePath(action.cwd || '~')
      if (!existsSync(targetPath) || !statSync(targetPath).isDirectory()) return false
      return launchAndMaybeHide(terminal.shellCommand(process.env), fallbackTerminalId, { cwd: targetPath, sessionId: action.sessionId })
    }
    if (action.kind === 'agent-session') {
      const projectPath = resolveHomePath(action.cwd || '~')
      const command = localShellCommand(agentTerminalArgv(action.agentId, action.agentSessionId))
      return launchAndMaybeHide(command, fallbackTerminalId, { cwd: projectPath, sessionId: action.sessionId })
    }
    const filePaths = action.filePaths.map(resolveHomePath)
    const cwd = action.cwd ? resolveHomePath(action.cwd) : dirname(filePaths[0])
    log.info('rpc_open_in_editor', { editorId: action.editorId, fallbackTerminalId, cwd, filePaths })
    const app = editorApp(action.editorId)
    if (!app) { log.warn('unknown_editor', { editorId: action.editorId }); return false }
    if (!app.isTerminal) return desktopPlatform.editors.open(app, filePaths, await warmCliPath())
    const command = localShellCommand([app.bin, ...(app.args ?? []), ...filePaths])
    return launchAndMaybeHide(command, fallbackTerminalId, { cwd })
  }

  async function openRemoteWorkspaceTarget(
    location: Extract<z.infer<typeof workspaceTargetRequestSchema>['location'], { kind: 'remote' }>,
    action: z.infer<typeof workspaceTargetRequestSchema>['action'],
    fallbackTerminalId: z.infer<typeof workspaceTargetRequestSchema>['fallbackTerminalId'],
  ): Promise<boolean> {
    const resolved = resolveRemoteSshTarget(location.installationId, location.os, location.fallbackSshTarget, deps.forwardedHosts)
    if (!resolved) {
      log.warn('remote_open_no_ssh_target', { installationId: location.installationId })
      return false
    }
    const { target: sshTarget, isWindows } = resolved
    let remoteCommand: string | null = null
    let sessionId: string | undefined
    if (action.kind === 'terminal' && isValidRemotePath(action.cwd, isWindows)) {
      remoteCommand = remoteShellCommand(action.cwd, isWindows)
      sessionId = action.sessionId
    } else if (action.kind === 'agent-session' && isValidRemotePath(action.cwd, isWindows)) {
      remoteCommand = remoteExecCommand(action.cwd, agentTerminalArgv(action.agentId, action.agentSessionId), isWindows)
      sessionId = action.sessionId
    } else if (action.kind === 'editor') {
      const app = editorApp(action.editorId)
      const editorArgs = app && !app.isTerminal ? remoteEditorFolderArgs(app.id, sshTarget, action.filePaths, isWindows) : null
      if (!app || (!app.isTerminal && !editorArgs) || !action.filePaths.every((p) => isValidRemotePath(p, isWindows))) {
        log.warn('remote_open_unsupported_editor', { editorId: action.editorId })
        return false
      }
      // A GUI editor runs here and reaches the host over SSH itself, with every folder in one window.
      if (editorArgs) return desktopPlatform.editors.open(app, editorArgs, await warmCliPath())
      const cwd = action.cwd && isValidRemotePath(action.cwd, isWindows) ? action.cwd : remoteDirName(action.filePaths[0], isWindows)
      remoteCommand = remoteExecCommand(cwd, [app.bin, ...(app.args ?? []), ...action.filePaths], isWindows)
    }
    if (!remoteCommand) return false
    return launchAndMaybeHide(sshTerminalCommand(sshTarget, remoteCommand), fallbackTerminalId, { sessionId })
  }

  server.register('openWorkspaceTarget', async (args) => {
    const parsed = workspaceTargetRequestSchema.safeParse(args[0])
    if (!parsed.success) {
      log.warn('invalid_open_workspace_target', { issues: parsed.error.issues.length })
      return false
    }
    const { location, action, fallbackTerminalId } = parsed.data
    return location.kind === 'local'
      ? openLocalWorkspaceTarget(action, fallbackTerminalId)
      : openRemoteWorkspaceTarget(location, action, fallbackTerminalId)
  })

  server.register('resolveTerminal', (args) => {
    const [fallbackTerminalId] = args
    return terminal.resolve(fallbackTerminalId ?? 'default-terminal')
  })

  server.register('detectEditors', async () => {
    log.info('rpc_detect_editors')
    // Join boot's PATH probe; a cold capability read must not start a blocking
    // login shell probe of its own. One path serves every editor and terminal.
    const cliPath = await warmCliPath()

    const editors = EDITOR_APPS
      .map((app) => desktopPlatform.editors.detect(app, cliPath))
      .filter((editor): editor is DetectedEditor => !!editor)
    const terminals = await terminal.detect(cliPath)

    log.info('editors_detected', { editors: editors.map(e => e.id), terminals: terminals.map(t => t.id) })
    return { editors, terminals }
  })
}
