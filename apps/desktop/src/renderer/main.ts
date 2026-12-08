import { startupTranscript } from '@solus/workspace-ui/contexts/workspace/startup-transcript'
import { attachSessionHistoryDeviceCache } from '@solus/workspace-ui/contexts/workspace/session-history-device-cache'
import '@solus/workspace-ui/index.css'
import { TransportDisconnectedError } from '@solus/client-core/ws-transport'
import { localHost } from '@solus/client-core/server-connection'
import type { KnownHost } from '@solus/client-core/known-host'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { installWindowSolusApi, mergeNativeOnlySolusApi } from '@solus/client-core/native-api-overlay'
import { createNoHostSolusApi } from '@solus/client-core/no-host-api'
import { renderFatal } from './boot-scene'
import { startScrollReveal } from '@solus/workspace-ui/lib/scroll-reveal'
import type { LocalConnectionInfo, NativeSolusAPI } from '@solus/contracts/host-api'
import { appWindowRequestOf, type AppWindowRequest } from '@solus/contracts/app-shortcuts'
import { keepLoadingMarkInPhase } from '@solus/workspace-ui/lib/loading-mark'

window.addEventListener('unhandledrejection', (event) => {
  if (event.reason instanceof TransportDisconnectedError) event.preventDefault()
})

startScrollReveal()
installWindowSolusApi(createNoHostSolusApi())

const root = document.getElementById('root')!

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

function bootWithoutLocalHost(nativeApi: NativeSolusAPI): void {
  const primary = serverConnections.openWithoutLocalHost()
  installWindowSolusApi(mergeNativeOnlySolusApi(primary.api, nativeApi))
}

async function boot(): Promise<void> {

  performance.mark('solus.boot.start')
  const nativeApi = window.solusNative
  if (!nativeApi) throw new Error('Native Solus bootstrap bridge is unavailable')
  const catalogReady = hostCatalog.load()
  const modulesReady = Promise.all([
    import('svelte'),
    import('./App.svelte'),
    import('@solus/workspace-ui/components/layout/WorkspaceLayout.svelte'),
  ])
  void modulesReady.catch(() => {})
  const local = await getLocalConnection(nativeApi)
  performance.mark('solus.boot.connection')
  let appMounted = false
  let stopBootWatch = () => {}
  if (local) {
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
  await catalogReady
  serverConnections.startCatalogSupervisors()
  performance.mark('solus.boot.transport')

  const [{ mount }, { default: App }, { default: initialWorkspaceLayout }] = await modulesReady
  performance.mark('solus.boot.modules')
  keepLoadingMarkInPhase(root)
  root.innerHTML = ''
  mount(App, {
    target: root,
    props: { initialWorkspaceLayout },
  })
  appMounted = true
  stopBootWatch()
  performance.mark('solus.boot.mounted')

  const notifyRendererIdle = () => nativeApi.rendererMounted()
  requestAnimationFrame(() => requestAnimationFrame(() => {
    nativeApi.rendererReady()
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(notifyRendererIdle, { timeout: 5_000 })
    } else {
      globalThis.setTimeout(notifyRendererIdle, 1_500)
    }
  }))
}

async function bootAppWindow(request: AppWindowRequest): Promise<void> {
  if (request.name) document.title = request.name
  const nativeApi = window.solusNative
  if (!nativeApi) throw new Error('Native Solus bootstrap bridge is unavailable')
  const catalogReady = hostCatalog.load()
  const modulesReady = Promise.all([import('svelte'), import('./shell/AppWindow.svelte')])
  void modulesReady.catch(() => {})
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
  await catalogReady
  const [{ mount }, { default: AppWindow }] = await modulesReady
  root.innerHTML = ''
  mount(AppWindow, { target: root, props: { request } })
}

const appWindowRequest = appWindowRequestOf(window.location.search)
void (appWindowRequest ? bootAppWindow(appWindowRequest) : boot()).catch(renderBootError)
