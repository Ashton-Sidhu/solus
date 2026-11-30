import { startupTranscript } from '@solus/workspace-ui/contexts/workspace/startup-transcript'
import { attachSessionHistoryDeviceCache } from '@solus/workspace-ui/contexts/workspace/session-history-device-cache'
import '@solus/workspace-ui/index.css'
import { TransportDisconnectedError } from '@solus/client-core/ws-transport'
import { localHost } from '@solus/client-core/server-connection'
import type { KnownHost } from '@solus/client-core/known-host'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { installWindowSolusApi, mergeNativeOnlySolusApi } from '@solus/client-core/native-api-overlay'
import { renderFatal } from './boot-scene'
import { startScrollReveal } from '@solus/workspace-ui/lib/scroll-reveal'
import type { LocalConnectionInfo, NativeSolusAPI } from '@solus/contracts/host-api'
import { appWindowRequestOf, type AppWindowRequest } from '@solus/contracts/app-shortcuts'
import { keepLoadingMarkInPhase } from '@solus/workspace-ui/lib/loading-mark'

window.addEventListener('unhandledrejection', (event) => {
  if (event.reason instanceof TransportDisconnectedError) event.preventDefault()
})

startScrollReveal()

const root = document.getElementById('root')!

/**
 * Boot can fail before a target resolves, so the error scene needs a host name
 * that is correct at every point in the sequence — not just after the target
 * has been read.
 */
let bootHost: KnownHost | null = null

function renderBootError(err: Parameters<typeof String>[0]): void {
  renderFatal(root, {
    hostLabel: bootHost?.label ?? 'Solus',
    error: err,
  })
  requestAnimationFrame(() => {
    window.solusNative?.rendererReady()
  })
}

async function getLocalConnection(nativeApi: NativeSolusAPI): Promise<LocalConnectionInfo | null> {
  return nativeApi.getLocalConnection()
}

/** Mounting does not wait: a host that is late or refuses shows in the app. */
function bootWithoutLocalHost(nativeApi: NativeSolusAPI): void {
  const primary = serverConnections.openWithoutLocalHost()
  // Only the local target carries the native methods, and this window has none.
  installWindowSolusApi(mergeNativeOnlySolusApi(primary.api, nativeApi))
}

async function boot(): Promise<void> {
  // First paint is the boot splash that scripts/vite-boot-splash.ts writes into
  // index.html (themed, painted before this module even evaluates), so there's nothing to
  // render here up front — it stays until the app mounts and clears #root.

  // Boot marks. The renderer is roughly two thirds of the app's startup time,
  // and these split it into the four stages that can each move independently:
  // the connection handshake, the socket, the app bundle, and the mount.
  // `scripts/measure-startup.ts` reads them back; devtools shows them inline.
  performance.mark('solus.boot.start')
  const nativeApi = window.solusNative
  if (!nativeApi) throw new Error('Native Solus bootstrap bridge is unavailable')
  const local = await getLocalConnection(nativeApi)
  performance.mark('solus.boot.connection')
  // The local server accepts the socket instantly, and RPC calls made before it
  // opens queue and flush automatically (see WsTransport.invoke/send) — so there
  // is nothing to wait for. Leave the boot shell up and mount straight into the
  // app, letting its own per-surface skeletons cover in-flight data.
  let appMounted = false
  let stopBootWatch = () => {}
  if (local) {
    // The window boots on its own machine, and that machine is the default for
    // new work. Another host is chosen per run with the Run on picker.
    const host = localHost(local)
    bootHost = host
    hostCatalog.addPageHost(host)
    serverConnections.attachNativeBridge(host.id, { refreshSessionToken: () => nativeApi.refreshLocalSessionToken(), nativeApi })
    const primary = serverConnections.setPrimary(host.id)
    installWindowSolusApi(primary.api)
    stopBootWatch = serverConnections.onReadinessChange((serverId, readiness) => {
      if (serverId === host.id && readiness === 'refused' && !appMounted) renderBootError(new Error(`${host.label} rejected the saved session token`))
    })
  } else {
    bootWithoutLocalHost(nativeApi)
  }
  attachSessionHistoryDeviceCache()
  void startupTranscript.prefetch()
  // Every catalog entry is eagerly desired: known remote hosts hold live
  // supervised sockets from boot, so their rows go live instead of cached. The
  // catalog names no listed host before its list is read (the servers store
  // chooses the list when it starts); each host it adds then is dialed.
  await hostCatalog.load()
  serverConnections.startCatalogSupervisors()
  performance.mark('solus.boot.transport')

  // Load the conversation renderer before mount, but let history arrive in the
  // background. A slow or offline host must not keep the workspace hidden.
  const [{ mount }, { default: App }, { default: initialWorkspaceLayout }] = await Promise.all([
    import('svelte'),
    import('./App.svelte'),
    import('@solus/workspace-ui/components/layout/WorkspaceLayout.svelte'),
  ])
  performance.mark('solus.boot.modules')
  // A loading mark that takes the splash's place continues its drawing.
  keepLoadingMarkInPhase(root)
  root.innerHTML = ''
  mount(App, {
    target: root,
    props: { initialWorkspaceLayout },
  })
  appMounted = true
  stopBootWatch()
  performance.mark('solus.boot.mounted')

  // Main starts the disk-heavy transcript index only after the renderer has had
  // a genuine idle window. The timeout still guarantees indexing eventually on
  // a continuously busy client.
  const notifyRendererIdle = () => nativeApi.rendererMounted()
  requestAnimationFrame(() => requestAnimationFrame(() => {
    // Keep the native window hidden through the first committed app frame so
    // its static boot shell is never surfaced.
    nativeApi.rendererReady()
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(notifyRendererIdle, { timeout: 5_000 })
    } else {
      globalThis.setTimeout(notifyRendererIdle, 1_500)
    }
  }))
}

/**
 * The page of an app window (docs/app-shortcuts.md §2): the same first steps
 * as the workspace window, then one app and nothing else. It does not run the
 * workspace modules and it does not dial the catalog's hosts: the app window
 * dials the host of its app when it knows which one that is.
 */
async function bootAppWindow(request: AppWindowRequest): Promise<void> {
  if (request.name) document.title = request.name
  const nativeApi = window.solusNative
  if (!nativeApi) throw new Error('Native Solus bootstrap bridge is unavailable')
  const local = await getLocalConnection(nativeApi)
  if (local) {
    const host = localHost(local)
    bootHost = host
    hostCatalog.addPageHost(host)
    serverConnections.attachNativeBridge(host.id, { refreshSessionToken: () => nativeApi.refreshLocalSessionToken(), nativeApi })
    installWindowSolusApi(serverConnections.setPrimary(host.id).api)
  } else {
    bootWithoutLocalHost(nativeApi)
  }
  await hostCatalog.load()
  const [{ mount }, { default: AppWindow }] = await Promise.all([import('svelte'), import('./shell/AppWindow.svelte')])
  root.innerHTML = ''
  mount(AppWindow, { target: root, props: { request } })
}

const appWindowRequest = appWindowRequestOf(window.location.search)
void (appWindowRequest ? bootAppWindow(appWindowRequest) : boot()).catch(renderBootError)
