import type { Debugger } from 'electron'
import type { CDPSession, ConnectOverCDPTransport, Page } from 'playwright-core'
import { z } from 'zod'
import { cutText } from '@solus/contracts/text-cut'
import { withTimeout } from './cdp-timeout'

type Command = {
  id: number
  sessionId?: string
  method: Parameters<CDPSession['send']>[0]
  params?: Parameters<CDPSession['send']>[1]
}

type SessionEvent = { sessionId?: string; targetInfo?: { type: string; targetId: string } }

const targetSchema = z.object({
  targetInfo: z.object({
    targetId: z.string().min(1),
    title: z.string(),
    url: z.string(),
  }),
})
const attachmentSchema = z.object({ sessionId: z.string().min(1) })

const pageCommands = new Set([
  'Log.enable', 'Network.enable', 'Page.enable', 'Page.getFrameTree', 'Page.getLayoutMetrics',
  'Page.setLifecycleEventsEnabled', 'Page.addScriptToEvaluateOnNewDocument', 'Page.createIsolatedWorld',
])
const guestEvents = new Set([
  'Page.javascriptDialogOpening', 'Page.javascriptDialogClosed', 'Page.fileChooserOpened', 'Page.windowOpen',
])

export class GuestAutomation implements ConnectOverCDPTransport {
  onmessage?: ConnectOverCDPTransport['onmessage']
  onclose?: ConnectOverCDPTransport['onclose']
  readonly page: Promise<Page>
  closed = false
  private pageSession?: string
  private readonly targets = new Map<string, string>()
  private readonly readers = new Map<string, string>()
  private readerId = 0
  private readonly frames = new Map<string, string>()

  constructor(private readonly cdp: Debugger, private readonly timeoutMs: number) {
    this.page = this.connect().catch(error => {
      this.close()
      throw error
    })
  }

  private async connect(): Promise<Page> {
    const { chromium } = await import('playwright-core')
    if (this.closed) throw new Error('The browser page was detached.')
    const browser = await chromium.connectOverCDP(this, { noDefaults: true, timeout: this.timeoutMs })
    const page = browser.contexts()[0]?.pages()[0]
    if (!page || page.isClosed() || this.closed) throw new Error('Cannot connect to the browser page.')
    page.setDefaultTimeout(this.timeoutMs)
    page.once('crash', () => this.close())
    page.once('close', () => this.close())
    return page
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.cdp.off('message', this.onEvent)
    this.frames.clear()
    this.targets.clear()
    this.readers.clear()
    if (this.pageSession && this.cdp.isAttached()) {
      void this.cdp.sendCommand('Target.detachFromTarget', { sessionId: this.pageSession }).catch(() => {})
    }
    this.onclose?.()
  }

  send(command: Command): void {
    if (this.closed) {
      queueMicrotask(() => this.onclose?.())
      return
    }
    const { id, sessionId, method } = command
    void withTimeout(this.dispatch(command), method, this.timeoutMs).then(
      result => this.onmessage?.({ id, sessionId, result }),
      error => {
        const message = cutText(error instanceof Error ? error.message : String(error), 2_000)
        this.onmessage?.({ id, sessionId, error: { code: -32000, message } })
      },
    )
  }

  private async dispatch({ sessionId, method, params }: Command): ReturnType<CDPSession['send']> {
    if (!sessionId) {
      // Playwright's newCDPSession asks for a browser session. Route its
      // isolated-world reads through the guest's existing target sessions only.
      if (method === 'Target.attachToBrowserTarget') return { sessionId: 'guest-readers' }
      if (method === 'Browser.getVersion' || method === 'Target.getTargetInfo') return this.cdp.sendCommand(method)
      if (method === 'Target.setAutoAttach') {
        if (!this.pageSession) await this.attachPage()
        return {}
      }
    } else if (sessionId === 'guest-readers') {
      return this.manageReader(method, params)
    } else if (this.readers.has(sessionId)) {
      if (method === 'Runtime.runIfWaitingForDebugger') return {}
      if (method === 'Page.getFrameTree' || method === 'Page.createIsolatedWorld' || method === 'Runtime.evaluate') {
        return this.cdp.sendCommand(method, params, this.readers.get(sessionId))
      }
    } else if (sessionId === this.pageSession || this.frames.has(sessionId)) {
      if (method === 'Target.setAutoAttach') {
        return this.cdp.sendCommand(method, {
          autoAttach: true,
          flatten: true,
          waitForDebuggerOnStart: false,
          filter: [{ type: 'iframe' }, { exclude: true }],
        }, sessionId)
      }
      if (pageCommands.has(method) || /^(DOM|Input|Runtime)\./.test(method)) {
        return this.cdp.sendCommand(method, params, sessionId)
      }
    }
    throw new Error(`The page debugger cannot run ${method} in this session.`)
  }

  private manageReader(method: Command['method'], params: Command['params']) {
    if (method === 'Target.attachToTarget' && params && 'targetId' in params && params.targetId) {
      const target = this.targets.get(params.targetId)
      if (target) {
        const reader = 'reader-' + ++this.readerId
        this.readers.set(reader, target)
        return { sessionId: reader }
      }
    }
    if (method === 'Target.detachFromTarget') {
      this.readers.delete(attachmentSchema.parse(params).sessionId)
      return {}
    }
    throw new Error('Cannot attach a reader outside this page.')
  }

  private async attachPage(): Promise<void> {
    const { targetInfo } = targetSchema.parse(await this.cdp.sendCommand('Target.getTargetInfo'))
    if (this.closed) return
    const { sessionId } = attachmentSchema.parse(await this.cdp.sendCommand('Target.attachToTarget', {
      targetId: targetInfo.targetId, flatten: true,
    }))
    if (this.closed) {
      await this.cdp.sendCommand('Target.detachFromTarget', { sessionId }).catch(() => {})
      return
    }
    this.pageSession = sessionId
    this.targets.set(targetInfo.targetId, sessionId)
    this.cdp.on('message', this.onEvent)
    this.onmessage?.({
      method: 'Target.attachedToTarget',
      params: {
        sessionId,
        targetInfo: { ...targetInfo, type: 'page', attached: true, canAccessOpener: false, browserContextId: 'guest' },
        waitingForDebugger: false,
      },
    })
  }

  private onEvent = (_event: Electron.Event, method: string, params: SessionEvent, sessionId: string): void => {
    if (!sessionId && method === 'Target.detachedFromTarget' && params.sessionId === this.pageSession) {
      this.pageSession = undefined
      this.close()
      return
    }
    if (sessionId !== this.pageSession && !this.frames.has(sessionId)) return
    if (method === 'Target.attachedToTarget') {
      if (!params.sessionId || params.targetInfo?.type !== 'iframe') return
      this.frames.set(params.sessionId, sessionId)
      this.targets.set(params.targetInfo.targetId, params.sessionId)
    } else if (method === 'Target.detachedFromTarget' && params.sessionId) {
      this.forgetFrame(params.sessionId)
    } else if (guestEvents.has(method)) return
    this.onmessage?.({ method, params, sessionId })
  }

  private forgetFrame(sessionId: string): void {
    this.frames.delete(sessionId)
    for (const [id, session] of this.targets) if (session === sessionId) this.targets.delete(id)
    for (const [child, parent] of this.frames) {
      if (parent === sessionId) this.forgetFrame(child)
    }
  }
}
