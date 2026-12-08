import { on } from 'node:events'
import type { SeatConnectStartResult } from '@solus/contracts/seats'
import { CodexAppServerClient } from '../agents/codex/codex-agent'
import type { CodexServerNotification } from '../agents/codex/codex-protocol'

export class CodexSignIn {
  readonly verification = Promise.withResolvers<SeatConnectStartResult>()
  private readonly stop = new AbortController()

  cancel(): void {
    this.stop.abort(new Error('Sign-in was cancelled.'))
  }

  async run(client: CodexAppServerClient, browserOnHost: boolean, timeoutMs: number): Promise<void> {
    const signal = this.stop.signal
    signal.throwIfAborted()
    const messages = on(client, 'notification', { signal })
    let loginId: string | undefined
    const interruptStart = () => { if (!loginId) client.shutdown() }
    signal.addEventListener('abort', interruptStart, { once: true })
    const timer = setTimeout(() => this.stop.abort(new Error('Codex sign-in timed out.')), timeoutMs)
    timer.unref()
    client.once('exit', () => {
      client.shutdown()
      this.stop.abort(new Error('Codex stopped during sign-in.'))
    })
    try {
      const type = browserOnHost ? 'chatgpt' : 'chatgptDeviceCode'
      const result = await client.request('account/login/start', { type })
      if (result.type !== type) throw new Error('Codex returned an unexpected sign-in method.')
      loginId = result.loginId
      signal.throwIfAborted()
      const url = new URL(result.type === 'chatgpt' ? result.authUrl : result.verificationUrl)
      if (url.protocol !== 'https:') throw new Error('Codex returned an invalid sign-in link.')
      this.verification.resolve(result.type === 'chatgpt'
        ? { verificationUrl: result.authUrl, finishesInBrowser: true, requiresCodeInput: false }
        : { verificationUrl: result.verificationUrl, userCode: result.userCode, requiresCodeInput: false })
      for await (const [message] of messages as AsyncIterable<[CodexServerNotification]>) {
        if (message.method !== 'account/login/completed' || message.params.loginId !== loginId) continue
        loginId = undefined
        if (!message.params.success) throw new Error(message.params.error || 'Codex sign-in failed.')
        return
      }
    } catch (error) {
      signal.throwIfAborted()
      throw error
    } finally {
      signal.removeEventListener('abort', interruptStart)
      clearTimeout(timer)
      await messages.return?.()
      if (loginId && client.hasStarted) await client.request('account/login/cancel', { loginId }, 2000).catch(() => {})
      client.shutdown()
    }
  }
}
