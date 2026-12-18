import { createServer, type RequestListener, type Server } from 'node:http'
import type { DatabaseUpgrade } from '@solus/contracts/database-upgrade'
import { BOOT_SPLASH_MARK, DATABASE_UPGRADE_MARKUP, DATABASE_UPGRADE_STYLE, showDatabaseUpgrade } from '@solus/contracts/database-upgrade-screen'
import { databaseUpgradeProgress } from '../db'
import { effectiveRemoteAccess } from '../host/settings'
import { resolveEffectiveServerOptions } from './bind-policy'
import { listenWithRetries } from './listen'
import { remoteAddressAdmission } from './private-network-access'

export function databaseUpgradePage(progress: DatabaseUpgrade | null): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Starting Solus</title>
<style>
  body { margin: 0; display: grid; min-height: 100dvh; background: #fbfaf6; }
  .dark body { background: #21201d; }
  ${DATABASE_UPGRADE_STYLE}
</style>
</head>
<body>
<main class="solus-upgrade">${BOOT_SPLASH_MARK}<div hidden>${DATABASE_UPGRADE_MARKUP}</div><strong hidden>Waiting for Solus to reconnect</strong></main>
<script>
  document.documentElement.classList.toggle('dark', matchMedia('(prefers-color-scheme: dark)').matches)
  const view = document.querySelector('main')
  const detail = view.querySelector('div')
  const waiting = view.lastElementChild
  const show = ${showDatabaseUpgrade}
  function update(progress) {
    waiting.hidden = true
    detail.hidden = !progress
    if (progress) show(view, progress)
  }
  update(${JSON.stringify(progress)})
  let failures = 0
  async function check() {
    try {
      const response = await fetch('/health', {cache:'no-store', signal:AbortSignal.timeout(5000)})
      const status = await response.json()
      if (response.ok && status.ok) return location.reload()
      update(status.upgrade)
      failures = 0
    } catch {
      if (++failures >= 3) {
        detail.hidden = true
        waiting.hidden = false
      }
    }
    setTimeout(check, 1000)
  }
  setTimeout(check, 1000)
</script>
</body>
</html>`
}

export function databaseUpgradeListener(allowed: (address: string | undefined) => boolean): RequestListener {
  return (request, response) => {
    if (!allowed(request.socket.remoteAddress)) {
      response.writeHead(403).end()
      return
    }
    const progress = databaseUpgradeProgress()
    const html = request.method === 'GET' && request.headers.accept?.includes('text/html') && request.url !== '/health'
    response.writeHead(503, {
      'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json',
      'Cache-Control': 'no-store',
      'Retry-After': '1',
      'Connection': 'close',
      'X-Content-Type-Options': 'nosniff',
    })
    response.end(html ? databaseUpgradePage(progress) : JSON.stringify({ ok: false, upgrade: progress }))
  }
}

export class DatabaseUpgradePage {
  private server?: Server
  port?: number

  async open(host: string | undefined, port: number): Promise<void> {
    const remoteAccess = effectiveRemoteAccess()
    const bind = resolveEffectiveServerOptions({ host, remoteAccess, remoteAllowed: remoteAccess !== 'off' })
    this.server = createServer(databaseUpgradeListener(remoteAddressAdmission(effectiveRemoteAccess)))
    this.port = await listenWithRetries(this.server, bind.host, port)
  }

  close(): void {
    if (!this.server?.listening) return
    this.server.close()
    this.server.closeAllConnections()
    this.server = undefined
  }
}
