import { execFile } from 'child_process'
import type { WebContents } from 'electron'
import { findOnPath, hostCliEnv } from '@solus/server/cli-env'
import { createLogger } from '@solus/server/logger'

const log = createLogger('main', 'wslg-clipboard-image')

const PASTE_GESTURE_MS = 1000
const POWERSHELL_TIMEOUT_MS = 5000
const MAX_IMAGE_BYTES = 64 * 1024 * 1024
const WINDOWS_POWERSHELL_DIR = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0'

const READ_IMAGE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -AssemblyName System.Drawing',
  '$image = [System.Windows.Forms.Clipboard]::GetImage()',
  'if ($null -eq $image) { exit 0 }',
  '$stream = New-Object System.IO.MemoryStream',
  '$image.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)',
  '[Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))',
].join('\n')

export function isWslGraphicalSession(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): boolean {
  return platform === 'linux'
    && (env.WSL_DISTRO_NAME !== undefined || env.WSL_INTEROP !== undefined)
    && [env.WAYLAND_DISPLAY, env.DISPLAY].some((value) => !!value?.trim())
    && env.SSH_CONNECTION === undefined
    && env.SSH_TTY === undefined
}

export function isPasteChord(input: Pick<Electron.Input, 'type' | 'key' | 'control' | 'shift' | 'alt' | 'meta' | 'isAutoRepeat'>): boolean {
  return input.type === 'keyDown' && input.control && !input.shift && !input.alt && !input.meta &&
    !input.isAutoRepeat && input.key.toLowerCase() === 'v'
}

export class PasteGestures {
  private readonly pastedAt = new WeakMap<WebContents, number>()
  private readonly reading = new WeakSet<WebContents>()

  constructor(private readonly now: () => number = Date.now) {}

  watch(contents: WebContents): void {
    contents.on('before-input-event', (_event, input) => {
      if (input.type !== 'keyDown') return
      if (isPasteChord(input)) this.note(contents)
      else this.pastedAt.delete(contents)
    })
    contents.on('blur', () => this.pastedAt.delete(contents))
  }

  note(contents: WebContents): void {
    this.pastedAt.set(contents, this.now())
  }

  async read(contents: WebContents, readImage: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
    const pastedAt = this.pastedAt.get(contents)
    this.pastedAt.delete(contents)
    if (pastedAt === undefined || this.now() - pastedAt > PASTE_GESTURE_MS || this.reading.has(contents)) return null
    this.reading.add(contents)
    try {
      return await readImage()
    } finally {
      this.reading.delete(contents)
    }
  }
}

export function decodeClipboardPng(stdout: string): Uint8Array | null {
  const base64 = stdout.trim()
  if (!base64 || base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) return null
  const bytes = Buffer.from(base64, 'base64')
  const isPng = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  return isPng ? new Uint8Array(bytes) : null
}

function readWindowsClipboardPng(): Promise<Uint8Array | null> {
  const env = hostCliEnv()
  const command = findOnPath('powershell.exe', `${env.PATH ?? ''}:${WINDOWS_POWERSHELL_DIR}`, false)
  if (!command) {
    log.warn('wslg_clipboard_powershell_missing', { searched: WINDOWS_POWERSHELL_DIR })
    return Promise.resolve(null)
  }
  const encodedScript = Buffer.from(READ_IMAGE_SCRIPT, 'utf16le').toString('base64')
  return new Promise((resolve) => {
    execFile(command, ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedScript], {
      encoding: 'utf8',
      env,
      timeout: POWERSHELL_TIMEOUT_MS,
      maxBuffer: Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4096,
      windowsHide: true,
    }, (error, stdout) => {
      if (error) {
        log.warn('wslg_clipboard_read_failed', { error: error.message })
        resolve(null)
        return
      }
      resolve(decodeClipboardPng(stdout))
    })
  })
}

export async function readPastedClipboardImage(gestures: PasteGestures, focused: () => WebContents | null): Promise<Uint8Array | null> {
  const contents = focused()
  if (!contents) return null
  const image = await gestures.read(contents, readWindowsClipboardPng)
  return image && focused() === contents ? image : null
}
