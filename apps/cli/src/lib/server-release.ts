import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { serverReleaseManifestSchema } from '@solus/contracts/server-update'
import { isManagedVersion } from '@solus/contracts/host-install'
import { verifyArchiveSha256 } from './update'
import { nodeBinary, windowsSystemTool } from './runtime'
import { versionsDir } from './version-store'

const releaseSchema = z.object({
  tag_name: z.string(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.url().startsWith('https://') })),
})

export function readReleaseManifest(installDir: string) {
  return serverReleaseManifestSchema.parse(JSON.parse(readFileSync(join(installDir, 'server-release.json'), 'utf8')))
}

export function assertCompatibleRelease(currentDir: string, nextDir: string, version: string): void {
  readReleaseManifest(currentDir)
  const next = readReleaseManifest(nextDir)
  if (next.version !== version) throw new Error('The release does not match the requested version.')
  if (!isManagedVersion(nextDir)) throw new Error('The release is missing server files.')
}

/** `onProgress` gets the part downloaded, 0 to 1, when the server names the size. */
async function download(url: string, file: string, onProgress?: (fraction: number) => void): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { 'user-agent': 'solus-updater' } })
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`)
  const total = Number(response.headers.get('content-length'))
  if (!onProgress || !response.body || !(total > 0)) {
    writeFileSync(file, Buffer.from(await response.arrayBuffer()))
    return
  }
  const chunks: Uint8Array[] = []
  let received = 0
  for await (const chunk of response.body) {
    chunks.push(chunk)
    received += chunk.byteLength
    onProgress(Math.min(1, received / total))
  }
  writeFileSync(file, Buffer.concat(chunks))
}

export async function runReleaseCommand(command: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore', timeout: 120_000 })
    child.once('error', reject)
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Release command failed (${code}).`)))
  })
}

/** The release archive for this host. Windows gets a `.zip`; Windows on ARM
 *  is not built (`docs/plans/windows.md` §6). */
export function serverArchiveName(platform: NodeJS.Platform, arch: string): string {
  if (platform !== 'win32') return `solus-server-${platform}-${arch}.tar.gz`
  if (arch !== 'x64') throw new Error(`Solus does not support Windows on ${arch}. Only x64 Windows is built and tested.`)
  return 'solus-server-win32-x64.zip'
}

/** Windows 10 and later ship bsdtar as `System32\tar.exe`, which reads a zip.
 *  Its full path is used, so an MSYS `tar` on PATH, which cannot, is never run. */
export function extractCommand(archive: string, destination: string, platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'win32') return [windowsSystemTool('tar.exe'), ['-xf', archive, '-C', destination]]
  return ['tar', ['-xzf', archive, '-C', destination]]
}

/** Stage beside `versions/`. Never touch `current` here — the caller
 *  finalizes into `versions/<version>` and activates it only once the
 *  running child confirms it started. */
export async function stageServerRelease(runtimeDir: string, currentDir: string, version: string, onProgress?: (fraction: number) => void): Promise<string> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version.')
  const repo = process.env.SOLUS_RELEASE_REPO || 'Ashton-Sidhu/solus'
  const apiBase = process.env.SOLUS_RELEASE_API_BASE || 'https://api.github.com'
  const response = await fetch(`${apiBase}/repos/${repo}/releases/tags/v${version}`, {
    signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'solus-updater' },
  })
  if (!response.ok) throw new Error(`Release lookup failed: HTTP ${response.status}`)
  const release = releaseSchema.parse(await response.json())
  if (release.tag_name !== `v${version}` && release.tag_name !== version) throw new Error('Release version mismatch.')
  const artifact = serverArchiveName(process.platform, process.arch)
  const asset = release.assets.find((entry) => entry.name === artifact)
  const sums = release.assets.find((entry) => entry.name === 'SHA256SUMS')
  if (!asset || !sums) throw new Error('This release has no server archive for this host.')
  mkdirSync(versionsDir(runtimeDir), { recursive: true })
  const stage = mkdtempSync(join(versionsDir(runtimeDir), '.download-'))
  const next = join(stage, 'install')
  try {
    const archive = join(stage, artifact)
    const checksum = join(stage, 'SHA256SUMS')
    await Promise.all([download(asset.browser_download_url, archive, onProgress), download(sums.browser_download_url, checksum)])
    verifyArchiveSha256(archive, readFileSync(checksum, 'utf8'), artifact)
    mkdirSync(next)
    await runReleaseCommand(...extractCommand(archive, next, process.platform))
    assertCompatibleRelease(currentDir, next, version)
    await runReleaseCommand(nodeBinary(next), ['--version'])
    return next
  } catch (error) {
    rmSync(stage, { recursive: true, force: true })
    throw error
  }
}
