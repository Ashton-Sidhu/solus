import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { app, BrowserWindow, MessageChannelMain, session, type WebContents, type WebContentsDidStartNavigationEventParams } from 'electron'
import { z } from 'zod'
import { createLogger } from '@solus/server/logger'
import { isBrowserPartition } from './browser-permissions'

const log = createLogger('browser', 'phone-passkeys.ts')
const promptWidth = 460
const inset = 12
const binary = z.string().min(1).max(8192).regex(/^[A-Za-z0-9_-]+$/)
const prfResult = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const options = z.strictObject({
  extensionInputs: z.strictObject({
    readLargeBlob: z.literal(true),
    prf: z.strictObject({ first: binary, second: binary.optional() }).optional(),
  }).optional(),
  rpId: z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/),
  challenge: binary,
  timeout: z.number().int().nonnegative().optional(),
  userVerification: z.enum(['preferred', 'required', 'discouraged']),
  allowCredentials: z.array(z.object({ type: z.literal('public-key'), id: binary.max(1364) })).max(128),
})
const message = z.union([
  z.object({ qr: z.string().max(177 ** 2).regex(/^[01]+$/).refine(value => Number.isInteger(Math.sqrt(value.length))) }),
  z.object({ connected: z.literal(true) }),
  z.object({ assertion: z.object({
    rawId: binary,
    extensionResults: z.strictObject({
      blob: z.string().max(1_398_102).regex(/^[A-Za-z0-9_-]*$/).optional(),
      prf: z.strictObject({ first: prfResult, second: prfResult.optional() }).optional(),
    }).optional(),
    response: z.object({
      clientDataJSON: binary.max(16384),
      authenticatorData: binary,
      signature: binary,
      userHandle: binary.nullable(),
    }),
  }) }),
])

async function usePhone(helper: string, prompt: BrowserWindow, signal: AbortSignal, origin: string, request: z.infer<typeof options>) {
  const { extensionInputs, ...publicKey } = request
  const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'ignore'], signal })
  const lines = createInterface({ input: child.stdout })
  child.on('error', () => lines.close())
  child.stdin.on('error', () => lines.close())
  const messages = lines[Symbol.asyncIterator]()
  child.stdin.end(JSON.stringify({ origin, publicKey, extensionInputs }))
  try {
    for await (const line of messages) {
      if (signal.aborted) return null
      const event = message.parse(JSON.parse(line))
      if ('assertion' in event) {
        const { extensionResults } = event.assertion
        log.debug('browser_phone_passkey_extensions', {
          requestedBlob: !!extensionInputs?.readLargeBlob,
          returnedBlob: extensionResults?.blob !== undefined,
          requestedPrf: !!extensionInputs?.prf,
          returnedPrf: !!extensionResults?.prf,
        })
        return event.assertion
      }
      await prompt.webContents.executeJavaScript('qr' in event
        ? `window.scanPasskey('${event.qr}')`
        : 'window.finishScan(true)')
    }
    return null
  } finally {
    if (child.exitCode === null && !child.killed) child.kill()
  }
}

function canStart(owner: BrowserWindow, guest: WebContents, host: WebContents, frame: Electron.WebFrameMain) {
  return owner.isFocused() && owner.isVisible() && guest.isFocused() && guest.mainFrame === frame && guest.hostWebContents === host
    && !guest.isDevToolsOpened() && frame.origin.startsWith('https://')
}

function anchorPrompt(prompt: BrowserWindow, owner: BrowserWindow, guestId: number, signal: AbortSignal) {
  const { port1, port2 } = new MessageChannelMain()
  const host = owner.webContents
  let pane: Electron.Rectangle | undefined
  let preferredHeight = 0
  let heightLimit = 0
  function position() {
    if (!pane || !preferredHeight || signal.aborted || prompt.isDestroyed() || owner.isDestroyed()) return
    const bounds = owner.getContentBounds()
    const zoom = host.getZoomFactor()
    const width = Math.min(promptWidth, Math.floor(pane.width * zoom) - inset * 2)
    const available = Math.floor(pane.height * zoom) - inset * 2
    if (width < 160 || available < 100) {
      prompt.close()
      return
    }
    if (heightLimit !== available) {
      heightLimit = available
      void prompt.webContents.executeJavaScript(
        `document.documentElement.style.setProperty('--pane-height', '${available}px')`,
      ).catch(() => {
        if (!prompt.isDestroyed()) prompt.close()
      })
    }
    const height = Math.min(preferredHeight, available)
    prompt.setBounds({
      x: bounds.x + Math.round((pane.x + pane.width / 2) * zoom - width / 2),
      y: bounds.y + Math.round((pane.y + pane.height / 2) * zoom - height / 2),
      width,
      height,
    })
    if (!prompt.isVisible()) prompt.show()
  }

  prompt.webContents.on('preferred-size-changed', (_event, size) => {
    preferredHeight = size.height
    position()
  })
  port1.on('message', ({ data }) => {
    pane = data
    position()
  })
  port1.on('close', () => {
    if (!prompt.isDestroyed()) prompt.close()
  })
  signal.addEventListener('abort', () => port1.close(), { once: true })
  port1.start()
  host.postMessage('solus:passkey-anchor', guestId, [port2])
}

export function registerPhonePasskeys(host: WebContents): void {
  if (app.isPackaged || process.platform !== 'darwin' || process.env.SOLUS_PHONE_PASSKEYS === '0') return
  const helper = join(app.getAppPath(), 'build/phone-passkeys/debug/solus-phone-passkeys')
  if (!existsSync(helper)) return
  const partitions = new WeakSet<Electron.Session>()
  let busy = false
  host.on('will-attach-webview', (_event, preferences, params) => {
    if (!isBrowserPartition(params.partition)) return
    partitions.add(session.fromPartition(params.partition))
    preferences.sandbox = true
    preferences.preload = join(app.getAppPath(), 'apps/desktop/src/preload/phone-passkeys.cjs')
  })
  host.on('did-attach-webview', (_event, guest) => {
    if (!partitions.has(guest.session)) return
    guest.ipc.handle('solus:phone-passkey', async (event, input) => {
      const frame = event.senderFrame
      const owner = BrowserWindow.fromWebContents(host)
      if (busy || !owner || !frame || !canStart(owner, guest, host, frame)) return null
      const origin = frame.origin
      const site = new URL(frame.url)
      const parsed = options.safeParse(input)
      if (site.origin !== origin || !parsed.success) return null
      const { rpId, timeout } = parsed.data
      if (site.hostname !== rpId && !site.hostname.endsWith('.' + rpId)) return null

      const prompt = new BrowserWindow({
        parent: owner, show: false, frame: false, transparent: true, width: promptWidth, height: 180,
        movable: false, skipTaskbar: true,
        resizable: false, minimizable: false, fullscreenable: false,
        webPreferences: {
          sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
          enablePreferredSizeMode: true, backgroundThrottling: false,
          partition: 'solus-phone-passkey-prompt',
        },
      })
      busy = true
      const controller = new AbortController()
      const { signal } = controller
      const cancel = () => controller.abort()
      const ownerHidden = () => {
        if (owner.isDestroyed() || !owner.isVisible() || owner.isMinimized()) cancel()
      }
      const navigation = (details: WebContentsDidStartNavigationEventParams) => {
        if (details.isMainFrame) cancel()
      }
      const stop = (request: Electron.IpcMainEvent) => {
        if (request.senderFrame === frame) cancel()
      }
      const live = () => !signal.aborted && !guest.isDestroyed() && !frame.detached
        && guest.mainFrame === frame && frame.origin === origin && !guest.isDevToolsOpened()
        && !owner.isDestroyed() && owner.isVisible()
      const timer = setTimeout(cancel, Math.min(timeout || 120_000, 120_000))
      const closed = new Promise<null>(resolve => {
        signal.addEventListener('abort', () => resolve(null), { once: true })
      })
      guest.on('did-start-navigation', navigation)
      guest.once('destroyed', cancel)
      guest.once('render-process-gone', cancel)
      guest.once('devtools-opened', cancel)
      guest.ipc.on('solus:cancel-phone-passkey', stop)
      owner.on('hide', ownerHidden)
      owner.once('minimize', cancel)
      owner.once('closed', cancel)
      prompt.once('closed', cancel)
      try {
        prompt.setContentProtection(true)
        prompt.webContents.on('will-navigate', e => e.preventDefault())
        prompt.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
        anchorPrompt(prompt, owner, guest.id, signal)
        await prompt.loadFile(join(app.getAppPath(), 'apps/desktop/src/main/browser/phone-passkeys.html'))
        if (!live()) return null
        const choice = prompt.webContents.executeJavaScript(`window.choosePasskey(${JSON.stringify(origin)})`)
        const action = await Promise.race([choice, closed])
        if (!live()) return null
        if (action === 'browser') return 'browser'
        if (action !== 'phone') return null
        const assertion = await Promise.race([usePhone(helper, prompt, signal, origin, parsed.data), closed])
        if (!live()) return null
        if (assertion) return assertion
        await prompt.webContents.executeJavaScript('window.finishScan(false)')
        await closed
        return null
      } catch {
        return null
      } finally {
        clearTimeout(timer)
        cancel()
        guest.removeListener('did-start-navigation', navigation)
        guest.removeListener('destroyed', cancel)
        guest.removeListener('render-process-gone', cancel)
        guest.removeListener('devtools-opened', cancel)
        if (!guest.isDestroyed()) guest.ipc.removeListener('solus:cancel-phone-passkey', stop)
        owner.removeListener('hide', ownerHidden)
        owner.removeListener('minimize', cancel)
        owner.removeListener('closed', cancel)
        if (!prompt.isDestroyed()) prompt.destroy()
        busy = false
      }
    })
  })
}
