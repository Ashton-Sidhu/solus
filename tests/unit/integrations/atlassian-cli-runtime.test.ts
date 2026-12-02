import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AtlassianCliInstallStep } from '@solus/contracts/atlassian-cli'
import { AtlassianCliRuntime, cliAssetName } from '@solus/server/integrations/atlassian-cli/cli-runtime'

/**
 * The install of the Atlassian CLI's binary (docs/plans/atlassian-cli-server.md
 * §12.4). What matters: Solus runs only a binary whose SHA-256 is the one
 * Atlassian publishes, each platform gets its own build, and the person sees
 * the progress and a reason when it fails.
 */

const root = mkdtempSync(join(tmpdir(), 'solus-atlassian-cli-runtime-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const BINARY = new TextEncoder().encode('#!/bin/sh\necho twg\n'.repeat(2000))
const SHA = createHash('sha256').update(BINARY).digest('hex')
const ASSET = 'twg-darwin-arm64-v9.9.9'

interface FakeRelease {
  sums?: string
  /** The asset's bytes; a function gives a stream of its own. */
  asset?: Uint8Array | (() => Response)
  fail?: boolean
}

function setup(name: string, release: FakeRelease, platform = 'darwin', arch = 'arm64') {
  const directory = join(root, name)
  mkdirSync(directory, { recursive: true })
  const steps: AtlassianCliInstallStep[] = []
  const requested: string[] = []
  const fakeFetch: typeof fetch = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input)
    requested.push(url)
    if (release.fail) throw new TypeError('fetch failed')
    if (url.endsWith('/SHA256SUMS-v9.9.9')) return new Response(release.sums ?? `${SHA}  ${ASSET}\n`)
    if (typeof release.asset === 'function') return release.asset()
    // Two chunks, so the test sees a byte count between zero and the whole.
    const bytes = release.asset ?? BINARY
    const half = Math.floor(bytes.length / 2)
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, half))
        controller.enqueue(bytes.slice(half))
        controller.close()
      },
    })
    return new Response(body, { headers: { 'content-length': String(bytes.length) } })
  }, { preconnect: fetch.preconnect })
  const runtime = new AtlassianCliRuntime({ directory, platform, arch, fetch: fakeFetch, onChange: (step) => steps.push(step), version: '9.9.9' })
  return { runtime, directory, steps, requested, release }
}

describe('the release asset', () => {
  test('each platform Atlassian builds for has its own asset, and Windows has .exe', () => {
    expect(cliAssetName('darwin', 'arm64', '1.4.8')).toBe('twg-darwin-arm64-v1.4.8')
    expect(cliAssetName('darwin', 'x64', '1.4.8')).toBe('twg-darwin-x64-v1.4.8')
    expect(cliAssetName('linux', 'arm64', '1.4.8')).toBe('twg-linux-arm64-v1.4.8')
    expect(cliAssetName('linux', 'x64', '1.4.8')).toBe('twg-linux-x64-v1.4.8')
    expect(cliAssetName('win32', 'arm64', '1.4.8')).toBe('twg-windows-arm64-v1.4.8.exe')
    expect(cliAssetName('win32', 'x64', '1.4.8')).toBe('twg-windows-x64-v1.4.8.exe')
    expect(cliAssetName('freebsd', 'x64', '1.4.8')).toBeNull()
    expect(cliAssetName('linux', 'ia32', '1.4.8')).toBeNull()
  })
})

describe('an install', () => {
  test('a download with Atlassian\'s checksum becomes the binary, and the person sees it grow', async () => {
    const { runtime, directory, steps } = setup('good', {})
    expect(runtime.status()).toEqual({ state: 'waiting' })
    expect(runtime.binaryPath()).toBeNull()

    expect(await runtime.install()).toEqual({ state: 'done', version: '9.9.9' })

    const binary = runtime.binaryPath()
    expect(binary).toBe(join(directory, '9.9.9', 'twg'))
    expect(readFileSync(join(directory, '9.9.9', 'twg'))).toEqual(Buffer.from(BINARY))
    if (process.platform !== 'win32') expect(statSync(join(directory, '9.9.9', 'twg')).mode & 0o111).not.toBe(0)
    // The states in order: downloading with a total, checking, done.
    expect(steps[0]).toEqual({ state: 'downloading', receivedBytes: 0, totalBytes: null })
    expect(steps).toContainEqual({ state: 'downloading', receivedBytes: BINARY.length, totalBytes: BINARY.length })
    expect(steps.map((step) => step.state).filter((state, index, all) => state !== all[index - 1])).toEqual(['downloading', 'checking', 'done'])
    expect(readdirSync(join(directory, '9.9.9'))).toEqual(['twg'])
  })

  test('a download that does not match the checksum is never the binary', async () => {
    // WHY: the checksum is the only thing between a changed download and a process that holds the person's Atlassian sign-in.
    const { runtime, directory } = setup('tampered', { asset: new TextEncoder().encode('not the build Atlassian published') })
    const step = await runtime.install()
    expect(step).toMatchObject({ state: 'failed', reason: 'checksum' })
    expect(runtime.binaryPath()).toBeNull()
    expect(existsSync(join(directory, '9.9.9', 'twg'))).toBe(false)
    expect(existsSync(join(directory, '9.9.9', 'twg.partial'))).toBe(false)
  })

  test('a checksum list that does not name the asset installs nothing', async () => {
    const { runtime, requested } = setup('no-sum', { sums: `${SHA}  twg-linux-x64-v9.9.9\n` })
    expect(await runtime.install()).toMatchObject({ state: 'failed', reason: 'network' })
    // The asset is not downloaded when there is nothing to compare it with.
    expect(requested.filter((url) => url.endsWith(ASSET))).toEqual([])
  })

  test('requests at the same time share one download', async () => {
    const { runtime, requested } = setup('shared', {})
    const [first, second] = await Promise.all([runtime.install(), runtime.install()])
    expect(first).toEqual(second)
    expect(requested.filter((url) => url.endsWith(ASSET))).toHaveLength(1)
  })

  test('a platform with no build fails with that reason and asks Atlassian for nothing', async () => {
    const { runtime, requested } = setup('unsupported', {}, 'freebsd', 'x64')
    expect(await runtime.install()).toMatchObject({ state: 'failed', reason: 'unsupported' })
    expect(requested).toEqual([])
  })

  test('a network failure is a reason, and the next try can succeed', async () => {
    const context = setup('retry', { fail: true })
    expect(await context.runtime.install()).toMatchObject({ state: 'failed', reason: 'network' })
    context.release.fail = false
    expect(await context.runtime.install()).toEqual({ state: 'done', version: '9.9.9' })
  })

  test('cancel stops the download, removes the partial file, and the install waits again', async () => {
    let cancelStream: (() => void) | undefined
    const { runtime, directory } = setup('cancelled', {
      asset: () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(BINARY.slice(0, 100))
          // The rest never arrives until the download is stopped.
          cancelStream = () => controller.error(new DOMException('aborted', 'AbortError'))
        },
      })),
    })
    const pending = runtime.install()
    await new Promise((resolve) => setTimeout(resolve, 50))
    runtime.cancel()
    cancelStream?.()
    expect(await pending).toEqual({ state: 'waiting' })
    expect(existsSync(join(directory, '9.9.9', 'twg.partial'))).toBe(false)
    expect(runtime.binaryPath()).toBeNull()
  })

  test('a binary that is in place needs no download', async () => {
    const { runtime, directory, requested } = setup('present', {})
    await runtime.install()
    const again = new AtlassianCliRuntime({ directory, platform: 'darwin', arch: 'arm64', fetch: () => { throw new Error('no request expected') }, onChange: () => undefined, version: '9.9.9' })
    expect(again.status()).toEqual({ state: 'done', version: '9.9.9' })
    expect(await again.install()).toEqual({ state: 'done', version: '9.9.9' })
    expect(requested).toHaveLength(2)
  })
})

describe('an update', () => {
  /** A host with the version 1.0.0 in place. */
  function installedOld(name: string, release: FakeRelease = {}) {
    const context = setup(name, release)
    mkdirSync(join(context.directory, '1.0.0'), { recursive: true })
    writeFileSync(join(context.directory, '1.0.0', 'twg'), 'old')
    return context
  }

  test('a newer version is installed beside the one in use, then it is the one that runs', async () => {
    const { runtime, directory, steps } = installedOld('update')
    expect(runtime.status()).toEqual({ state: 'done', version: '1.0.0' })
    expect(runtime.binaryPath()).toBe(join(directory, '1.0.0', 'twg'))

    expect(await runtime.updateTo('9.9.9')).toEqual({ state: 'done', version: '9.9.9' })

    expect(runtime.binaryPath()).toBe(join(directory, '9.9.9', 'twg'))
    expect(readFileSync(join(directory, '9.9.9', 'twg'))).toEqual(Buffer.from(BINARY))
    // The older version is removed once the newer one is in place.
    expect(readdirSync(directory)).toEqual(['9.9.9'])
    // WHY: agents call the CLI while an update runs. Each state before the end still names the old version as the one in use.
    const during = steps.slice(0, -1)
    expect(during.length).toBeGreaterThan(0)
    expect(during.every((step) => step.state === 'done' && step.version === '1.0.0' && step.update?.version === '9.9.9')).toBe(true)
    expect(during.map((step) => step.state === 'done' ? step.update?.state : null).filter((state, index, all) => state !== all[index - 1])).toEqual(['downloading', 'checking'])
  })

  test('a failed update leaves the installed version in use, says so, and the next try can succeed', async () => {
    const context = installedOld('update-failed', { asset: new TextEncoder().encode('not the build Atlassian published') })
    const failed = await context.runtime.updateTo('9.9.9')
    expect(failed).toMatchObject({ state: 'done', version: '1.0.0', update: { state: 'failed', version: '9.9.9' } })
    expect(context.runtime.binaryPath()).toBe(join(context.directory, '1.0.0', 'twg'))
    expect(existsSync(join(context.directory, '9.9.9', 'twg'))).toBe(false)

    context.release.asset = BINARY
    expect(await context.runtime.updateTo('9.9.9')).toEqual({ state: 'done', version: '9.9.9' })
  })

  test('a version that is not newer is never installed', async () => {
    // WHY: an older CLI can lack what a person's CLI home was written with. Solus never goes back.
    const { runtime, requested } = installedOld('no-downgrade')
    expect(await runtime.updateTo('1.0.0')).toEqual({ state: 'done', version: '1.0.0' })
    expect(await runtime.updateTo('0.9.9')).toEqual({ state: 'done', version: '1.0.0' })
    expect(requested).toEqual([])
  })

  test('nothing is updated on a host that never installed the CLI', async () => {
    const { runtime, requested } = setup('update-nothing', {})
    expect(await runtime.updateTo('9.9.9')).toEqual({ state: 'waiting' })
    expect(requested).toEqual([])
  })

  test('an older version that stayed on the disk is removed at the next check', async () => {
    // On Windows the version that a login still ran stayed after the update (134 MB). It must not stay until the next release.
    const { runtime, directory } = installedOld('left-over')
    mkdirSync(join(directory, '1.10.0'), { recursive: true })
    writeFileSync(join(directory, '1.10.0', 'twg'), 'newer')
    await runtime.removeOlderVersions()
    expect(readdirSync(directory)).toEqual(['1.10.0'])
    expect(runtime.binaryPath()).toBe(join(directory, '1.10.0', 'twg'))
  })

  test('the newest version in place is the one that runs, when an older one could not be removed', () => {
    // On Windows a version that a call still runs stays on the disk after an update.
    const { runtime, directory } = installedOld('two-versions')
    mkdirSync(join(directory, '1.10.0'), { recursive: true })
    writeFileSync(join(directory, '1.10.0', 'twg'), 'newer')
    mkdirSync(join(directory, '1.9.0'), { recursive: true })
    expect(runtime.status()).toEqual({ state: 'done', version: '1.10.0' })
  })
})
