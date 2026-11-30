import { expect, mock, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const transpiler = new Bun.Transpiler({ loader: 'ts' })

for (const client of ['desktop', 'web'] as const) {
  test(`${client} mounts and becomes ready while restored history is still pending`, async () => {
    const path = client === 'desktop' ? 'apps/desktop/src/renderer/main.ts' : 'apps/client/src/main.ts'
    const name = client === 'desktop' ? 'boot' : 'connectToServer'
    const source = ts.createSourceFile(path, readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'),
      ts.ScriptTarget.Latest, true)
    const declaration = source.statements.find((statement) =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name)
    if (!declaration) throw new Error(`Missing ${name}`)
    const executable = transpiler.transformSync(declaration.getText(source)).replaceAll('import(', 'loadModule(')
    let finishHistory!: () => void
    const history = new Promise<void>((resolve) => { finishHistory = resolve })
    const mounted = mock(() => ({}))
    const ready = mock(() => {})
    const prefetch = mock(() => history)
    const frames: FrameRequestCallback[] = []
    const host = { id: 'saved-host', label: 'Saved host', sessionToken: '', installationId: 'saved-host', lastConnected: 0, routes: [] }
    const nativeApi = { refreshLocalSessionToken() {}, rendererReady: ready, rendererMounted() {} }
    const dependencies = {
      performance: { mark() {} },
      window: { solusNative: nativeApi },
      getLocalConnection: async () => ({}),
      localHost: () => host,
      hostCatalog: { load: async () => {}, touchLastConnected() {}, addPageHost() {} },
      serverConnections: {
        attachNativeBridge() {},
        presenceOf: () => 'present',
        setPrimary: () => ({ api: {} }),
        onReadinessChange: () => () => {},
        resolveId: (serverId: string) => serverId,
        ensure() {},
        startCatalogSupervisors() {},
      },
      installWindowSolusApi() {},
      attachSessionHistoryDeviceCache() {},
      startupTranscript: { prefetch },
      loadModule: async () => ({ mount: mounted, default: {} }),
      loadWorkspaceApp: async () => ({ default: {} }),
      mount: mounted,
      requestAnimationFrame: (callback: FrameRequestCallback) => { frames.push(callback); return frames.length },
      globalThis: { setTimeout() {} },
      toasts: { dismiss() {}, error(message: string) { throw new Error(message) } },
      installServiceWorkerMessageBridge() {},
      pageStyled: Promise.resolve(),
      removeBootSplash() {},
      setActiveServerId() {},
      isStaleBuildError: () => false,
    }
    const run = new Function(...Object.keys(dependencies), `
      let bootHost, solusApp;
      let connectionGeneration = 0;
      const pendingNotificationRoute = null;
      const root = { innerHTML: '' };
      ${executable}
      return ${name}('saved-host');
    `)
    const boot = run(...Object.values(dependencies))
    // Desktop signals the native shell; web is ready once its boot settles.
    if (client === 'web') boot.then(ready)
    try {
      // Drain the resolved module imports without settling history or using timers.
      for (let turn = 0; turn < 12; turn++) await Promise.resolve()
      expect(prefetch).toHaveBeenCalledTimes(1)
      expect(mounted).toHaveBeenCalledTimes(1)
      while (frames.length) frames.shift()!(0)
      expect(ready).toHaveBeenCalledTimes(1)
    } finally {
      finishHistory()
      await boot
    }
    expect(mounted).toHaveBeenCalledTimes(1)
  })
}
