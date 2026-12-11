import { startupTranscript } from '@solus/workspace-ui/contexts/workspace/startup-transcript'
import { attachSessionHistoryDeviceCache } from '@solus/workspace-ui/contexts/workspace/session-history-device-cache'
import { mount, unmount } from 'svelte'
import '@solus/workspace-ui/index.css'
import { TransportDisconnectedError } from '@solus/client-core/ws-transport'
import { guestRouteUrl, loadGuestIdentity, newGuestId, resolveShareLink, saveGuestIdentity, type GuestIdentity } from '@solus/client-core/guest-link'
import { isGuestLinkResource, parseCloudShareLink, type GuestLink } from '@solus/contracts/sharing'
import { shareLinkOpening, type GuestOpening } from './lib/share-link-opening'
import { accountSettingsDestination } from '@solus/contracts/account-web'
import { addressedBootIntent, type BootIntent } from './lib/boot-intent'
import { knownRunnerFor } from '@solus/client-core/session-runner'
import { guestBoot, type GuestShare } from './lib/guest-boot.svelte'
import type { ConnectionsServerInfo } from '@solus/contracts/host-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { hostListSourceFor } from '@solus/client-core/host-list-source'
import { webCloudApi } from '@solus/client-core/sdk/cloud-api'
import { accountDocumentCall, type AccountDocumentCall } from '@solus/client-core/account-documents'
import { cloudAccount, configureCloudAccount, webCloudAccount } from '@solus/client-core/cloud-account'
import { appPairLink, pairServer } from '@solus/client-core/pairing'
import { defaultDeviceLabel } from '@solus/client-core/device-label'
import { adoptAccountOrigin } from '@solus/client-core/uplink-account'
import { accountOriginShell } from './lib/account-origin'
import type { HostRoute } from '@solus/contracts/host-routes'
import { MAX_WEB_TOKEN_HOSTS } from '@solus/contracts/uplink'
import { WEB_SIGN_OUT_CHANNEL, WebTokenSession } from '@solus/client-core/web-token-session'
import { pairTokenFromLocation, pairHostFromLocation, probeServer } from './lib/connect'
import { probeServingOrigin } from './lib/add-host'
import { webState } from './lib/web-state.svelte'
import { registerServiceWorker } from './lib/service-worker'
import { toasts } from '@solus/workspace-ui/lib/toasts'
import { startScrollReveal } from '@solus/workspace-ui/lib/scroll-reveal'
import WebToaster from './components/WebToaster.svelte'
import { stylesheetsApplied } from './lib/page-styles'
import { BOOT_SPLASH_ID } from '@solus/workspace-ui/lib/boot-splash'
import { keepLoadingMarkInPhase } from '@solus/workspace-ui/lib/loading-mark'
import { installWindowSolusApi } from '@solus/client-core/native-api-overlay'
import { createNoHostSolusApi } from '@solus/client-core/no-host-api'
import { z } from 'zod'
import { systemAlertTargetSchema, type SystemAlertTarget } from '@solus/contracts/notifications'

const alertClickSchema = systemAlertTargetSchema.extend({ type: z.literal('solus:notification-click') })

window.addEventListener('unhandledrejection', (event) => {
  if (event.reason instanceof TransportDisconnectedError) event.preventDefault()
})

window.addEventListener('solus:open-server-connect', () => webState.openServerSetup())

startScrollReveal()

let openedAlert = consumeColdAlert()

function consumeColdAlert(): SystemAlertTarget | undefined {
  const url = new URL(location.href)
  const alert = systemAlertTargetSchema.safeParse({ sourceId: url.searchParams.get('alertSource'), eventId: url.searchParams.get('alertEvent') })
  if (!alert.success) return undefined
  url.searchParams.delete('alertSource')
  url.searchParams.delete('alertEvent')
  history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  return alert.data
}

const root = document.getElementById('root')!
const accountShell = accountOriginShell(document)
const isSharePath = (pathname: string) => /^\/(w|s|t)\//.test(pathname)
const webSession = accountShell?.signedIn
  ? new WebTokenSession({
    origin: location.origin,
    identity: accountShell.signedIn.identity,
    signedInAt: accountShell.signedIn.signedInAt,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    onSignedOut: () => {
      const returnTo = `${location.pathname}${location.search}${location.hash}`
      if (!isSharePath(returnTo)) location.assign(`/sign-in?next=${encodeURIComponent(returnTo)}`)
    },
    channel: new BroadcastChannel(WEB_SIGN_OUT_CHANNEL),
  })
  : null
const stopHostReadyMark = serverConnections.onReadinessChange((_serverId, readiness) => {
  if (readiness !== 'ready') return
  performance.mark('solus:host-ready')
  stopHostReadyMark()
})
mount(WebToaster, { target: root })

const pageStyled = stylesheetsApplied(document)

function removeBootSplash(): void {
  const splash = document.getElementById(BOOT_SPLASH_ID)
  if (splash) keepLoadingMarkInPhase(splash)
  splash?.remove()
}

function revealPage(): void {
  void pageStyled.then(removeBootSplash)
}

let solusApp: ReturnType<typeof mount> | null = null
let serviceWorkerBridgeInstalled = false
let connectionGeneration = 0
let workspaceAppImport: Promise<typeof import('./App.svelte')> | null = null

function loadWorkspaceApp(): Promise<typeof import('./App.svelte')> {
  if (!workspaceAppImport) {
    workspaceAppImport = import('./App.svelte').then((module) => {
      performance.mark('solus:workspace-code')
      return module
    }, (error) => {
      workspaceAppImport = null
      throw error
    })
  }
  return workspaceAppImport
}

function installServiceWorkerMessageBridge(): void {
  if (serviceWorkerBridgeInstalled || !('serviceWorker' in navigator)) return
  serviceWorkerBridgeInstalled = true
  registerServiceWorker()
  navigator.serviceWorker.addEventListener('message', (event) => {
    const click = alertClickSchema.safeParse(event.data)
    if (!click.success) return
    const { sourceId, eventId } = click.data
    window.focus()
    if (solusApp) window.dispatchEvent(new CustomEvent('solus:open-alert', { detail: { sourceId, eventId } }))
    else openedAlert = { sourceId, eventId }
  })
}

async function connectToServer(serverId: string, intent?: BootIntent): Promise<void> {
  const generation = ++connectionGeneration
  toasts.dismiss()
  const primary = serverConnections.choosePrimary(serverId)
  installWindowSolusApi(primary.api)
  installServiceWorkerMessageBridge()
  const firstServerId = intent?.firstServerId
    ? serverConnections.resolveId(intent.firstServerId)
    : intent?.runnerHostId ? knownRunnerFor(intent.runnerHostId) : null
  if (firstServerId && firstServerId !== serverId) serverConnections.ensure(firstServerId)
  attachSessionHistoryDeviceCache()
  if (!intent?.opensResource) void startupTranscript.prefetch()
  serverConnections.startCatalogSupervisors()
  hostCatalog.touchLastConnected(serverId)

  await mountWorkspace(generation)
}

async function mountWorkspace(generation: number, servingHostPairAddress?: string): Promise<void> {
  try {
    const [{ default: App }] = await Promise.all([loadWorkspaceApp(), pageStyled])
    if (generation !== connectionGeneration) return
    removeBootSplash()
    solusApp = mount(App, { target: root, props: { servingHostPairAddress, openedAlert } })
    openedAlert = undefined
  } catch (error) {
    if (generation !== connectionGeneration) return
    revealPage()
    toasts.error(error instanceof Error ? error.message : 'Workspace failed to load')
  }
}

installWindowSolusApi(createNoHostSolusApi())

function offerAppOrPair(pairToken: string): void {
  const hostUrl = pairHostFromLocation(location.href)
  if (!matchMedia('(pointer: coarse)').matches) {
    void pairFromLocation(pairToken, hostUrl)
    return
  }
  const appLink = appPairLink(location.href)
  history.replaceState({}, '', '/')
  void Promise.all([import('./routes/PairInApp.svelte'), pageStyled]).then(([{ default: PairInApp }]) => {
    removeBootSplash()
    const page = mount(PairInApp, {
      target: root,
      props: {
        appLink,
        onContinue: () => {
          void unmount(page)
          void pairFromLocation(pairToken, hostUrl)
        },
      },
    })
  })
}

async function pairFromLocation(pairToken: string, hostUrl: string | null): Promise<void> {
  history.replaceState({}, '', '/')
  try {
    if (hostUrl && !(await probeServer(hostUrl)).ok) throw new Error('This Tailscale host did not answer.')
    void loadWorkspaceApp().catch(() => {})
    const { server } = await pairServer({
      url: hostUrl ?? location.origin,
      pairToken,
      deviceLabel: defaultDeviceLabel(),
    })
    await hostCatalog.load()
    if (!hostUrl) serverConnections.setServingHostId(server.id)
    const { listError } = await hostCatalog.pair(server)
    if (listError) toasts.error(`${server.label} is paired here but not yet on your host list`)
    await connectToServer(server.id)
  } catch (err) {
    await bootFromCatalog()
    toasts.error(err instanceof Error ? err.message : String(err))
  }
}

async function adoptCloudDirectory(): Promise<void> {
  if (accountShell) await adoptAccountOrigin(location.origin, webSession, accountShell)
  await hostCatalog.refreshDirectory()
}

function webAccountDocuments(): AccountDocumentCall | null {
  const account = cloudAccount()
  return account ? accountDocumentCall(webCloudApi(account.consoleUrl, account.session)) : null
}

async function bootFromCatalog(intent?: BootIntent): Promise<void> {
  if (intent?.opensResource) webState.openedFromLink = true
  await hostCatalog.load()
  const directory = adoptCloudDirectory().catch((error) => {
    console.warn("[solus:boot] cloud directory unavailable", error)
  })
  void loadWorkspaceApp().catch(() => {})
  const serving = accountShell ? null : await probeServingOrigin(location.origin)
  const servingHost = serving?.known ?? serving?.entry
  if (servingHost) {
    hostCatalog.addPageHost(servingHost)
    serverConnections.setServingHostId(servingHost.id)
  }
  const list = hostCatalog.useListSource(hostListSourceFor({
    accountDocuments: webAccountDocuments(),
    deviceHost: servingHost
      ? { id: servingHost.id, api: serverConnections.apiFor(servingHost.id), events: serverConnections.eventsFor(servingHost.id) }
      : null,
    deviceStorage: localStorage,
  }))
  const pickPrimary = () => {
    const chosenId = serverConnections.chosenPrimaryId()
    const catalog = serverConnections.catalogServerIds()
    return catalog.find((serverId) => serverId === chosenId) ?? servingHost?.id ?? catalog[0]
  }
  let firstId = pickPrimary()
  if (!servingHost && !firstId) {
    await Promise.all([directory, list])
    firstId = pickPrimary()
  } else if (!servingHost) {
    void Promise.all([directory, list]).then(() => serverConnections.startCatalogSupervisors())
  }
  if (firstId) void connectToServer(firstId, intent)
  else if (webSession && intent?.hostlessPage) {
    const [{ default: AccountSettings }] = await Promise.all([import('./routes/AccountSettings.svelte'), pageStyled])
    removeBootSplash()
    mount(AccountSettings, { target: root, props: { page: intent.hostlessPage } })
  } else {
    installServiceWorkerMessageBridge()
    serverConnections.startCatalogSupervisors()
    await mountWorkspace(++connectionGeneration, serving ? location.origin : undefined)
  }
}



let guestAppImport: Promise<typeof import('./GuestApp.svelte')> | null = null

function loadGuestApp(): Promise<typeof import('./GuestApp.svelte')> {
  if (!guestAppImport) {
    guestAppImport = import('./GuestApp.svelte').catch((error) => {
      guestAppImport = null
      throw error
    })
  }
  return guestAppImport
}

async function openShareLink(link: GuestLink): Promise<void> {
  const state = webSession?.state()
  const signedIn = webSession && state?.kind === 'signed-in' ? { account: webSession, name: state.identity.name || state.identity.email, userId: state.identity.sub } : null
  const token = signedIn ? await signedIn.account.accessToken({ kind: 'api' }) : null
  const opening = shareLinkOpening(await resolveShareLink(location.origin, link.secret, token), link, location.origin)
  if (opening.kind !== 'member') {
    void bootGuest(link, opening, signedIn)
    return
  }
  history.replaceState(null, '', opening.address)
  void bootFromCatalog({ firstServerId: null, runnerHostId: opening.runnerHostId, opensResource: true })
}

async function bootGuest(link: GuestLink, opening: GuestOpening, signedIn: { name: string; userId: string } | null): Promise<void> {
  guestBoot.link = link
  guestBoot.displayName = loadGuestIdentity()?.displayName ?? ''
  guestBoot.signedInAs = signedIn?.name ?? null
  guestBoot.accountUserId = signedIn?.userId ?? null
  if (opening.kind === 'failed') guestBoot.fail(opening.reason)
  else void loadGuestApp().catch(() => {})
  const [{ default: GuestLanding }] = await Promise.all([import('./routes/GuestLanding.svelte'), pageStyled])
  removeBootSplash()
  const landing = mount(GuestLanding, {
    target: root,
    props: { onContinue: (displayName: string) => void connectGuest(link, opening, displayName, () => void unmount(landing)) },
  })
  if (signedIn && opening.kind === 'guest') void connectGuest(link, opening, signedIn.name, () => void unmount(landing))
}

const GUEST_SERVER_ID = 'guest:workspace'

async function connectGuest(link: GuestLink, opening: GuestOpening, displayName: string, onShellMounted: () => void): Promise<void> {
  if (guestBoot.phase === 'connecting') return
  if (opening.kind === 'failed') {
    guestBoot.fail(opening.reason)
    return
  }
  const mirror: HostRoute[] = opening.mirror ? [{ kind: 'tunnel', url: opening.mirror }] : []
  const hostUrl = guestRouteUrl(opening.host, location.origin)
  const url = hostUrl ?? mirror[0]?.url
  if (!url) {
    guestBoot.fail('Nobody can reach the computer this was shared from right now.')
    return
  }
  guestBoot.phase = 'connecting'
  guestBoot.error = null
  const identity: GuestIdentity = { guestId: loadGuestIdentity()?.guestId ?? newGuestId(), displayName }
  saveGuestIdentity(identity)
  const generation = ++connectionGeneration
  toasts.dismiss()
  hostCatalog.addPageHost({
    id: GUEST_SERVER_ID,
    label: 'Shared resource',
    sessionToken: '',
    hostId: GUEST_SERVER_ID,
    lastConnected: 0,
    routes: opening.host,
    fallbackRoutes: mirror,
    guest: { shareSecret: link.secret, guestId: identity.guestId, displayName: identity.displayName },
  })
  const connection = serverConnections.setPrimary(GUEST_SERVER_ID)
  installWindowSolusApi(connection.api)
  serverConnections.onReadinessChange((serverId, readiness) => {
    if (serverId !== GUEST_SERVER_ID || generation !== connectionGeneration) return
    if (readiness === 'ready') guestBoot.live = !mirror.some((route) => route.url === connection.target.url)
    else if (readiness === 'refused' && serverConnections.readinessFor(serverId).refusedReason === 'auth') guestBoot.revoke()
    else if (readiness === 'unreachable' && guestBoot.phase === 'connecting') guestBoot.fail('The computer this was shared from did not answer.')
  })

  try {
    const info = await serverConnections.serverInfoFor(GUEST_SERVER_ID)
    if (generation !== connectionGeneration || guestBoot.phase !== 'connecting') return
    const share = linkShare(info, link)
    if (!share) {
      guestBoot.fail('This link does not match the shared resource.')
      return
    }
    guestBoot.serverId = GUEST_SERVER_ID
    guestBoot.share = share
    guestBoot.displayName = info.displayName ?? identity.displayName
    const { default: GuestApp } = await loadGuestApp()
    if (generation !== connectionGeneration) return
    onShellMounted()
    guestBoot.phase = 'ready'
    solusApp = mount(GuestApp, { target: root, props: { serverId: GUEST_SERVER_ID, share } })
  } catch (error) {
    if (generation !== connectionGeneration || guestBoot.revoked) return
    guestBoot.fail(error instanceof Error ? error.message : 'The computer this was shared from did not answer')
  }
}

function linkShare(info: ConnectionsServerInfo, link: GuestLink): GuestShare | null {
  const resource = info.share?.resource
  if (info.principal !== 'guest' || !info.share || !resource || !isGuestLinkResource(resource)) return null
  return resource.kind === link.resource.kind && resource.id === link.resource.id ? { resource, role: info.share.role } : null
}

async function startPage(): Promise<void> {
  const accountPage = accountSettingsDestination(location.pathname)
  webSession?.start(dialableHostIds())
  if (accountPage && webSession && accountShell && !accountShell.directory?.hosts.length) {
    configureCloudAccount(webCloudAccount(location.origin, webSession, fetch, accountShell.settingsJson), accountShell.account)
    const [{ default: AccountSettings }] = await Promise.all([import('./routes/AccountSettings.svelte'), pageStyled])
    removeBootSplash()
    mount(AccountSettings, { target: root, props: { page: accountPage } })
    return
  }
  const bootPairToken = pairTokenFromLocation(location.href)
  if (bootPairToken) {
    offerAppOrPair(bootPairToken)
    return
  }
  const bootShareLink = parseCloudShareLink(location.pathname, location.hash)
  if (bootShareLink) {
    void openShareLink(bootShareLink)
  } else if (/^\/(w|s)\//.test(location.pathname)) {
    void Promise.all([import('./routes/GuestLanding.svelte'), pageStyled]).then(([{ default: GuestLanding }]) => {
      guestBoot.fail('This link is incomplete. Ask the sharer to copy it again.')
      removeBootSplash()
      mount(GuestLanding, { target: root, props: { onContinue: () => {} } })
    })
  } else {
    void bootFromCatalog(addressedBootIntent(location.pathname))
  }
}

function dialableHostIds(): string[] {
  const hosts = accountShell?.directory?.hosts ?? []
  return hosts.filter((host) => host.routes.length > 0).map((host) => host.hostId).slice(0, MAX_WEB_TOKEN_HOSTS)
}

void startPage()
