import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { serverArchiveName, serverReleaseManifestSchema } from '@solus/contracts/server-update'
import { isManagedVersion } from '@solus/contracts/host-install'
import { verifyArchiveSha256 } from './update'
import { nodeBinary, windowsSystemTool } from './runtime'
import { renameRetrying } from './rename-retry'
import { versionsDir } from './version-store'

const releaseSchema = z.object({
  tag_name: z.string(),
  draft: z.literal(false).optional(),
  prerelease: z.literal(false).optional(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.url().startsWith('https://'), state: z.string().optional() })),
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

async function download(url: string, file: string, signal: AbortSignal, onProgress?: (fraction: number) => void): Promise<void> {
  const response = await fetch(url, { signal, headers: { 'user-agent': 'solus-updater' } })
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

export { serverArchiveName }

export function extractCommand(archive: string, destination: string, platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'win32') return [windowsSystemTool('tar.exe'), ['-xf', archive, '-C', destination]]
  return ['tar', ['-xzf', archive, '-C', destination]]
}

function hasPreparedArchive(directory: string, source: string, artifact: string): boolean {
  try {
    if (readFileSync(join(directory, 'source'), 'utf8') !== source) return false
    verifyArchiveSha256(join(directory, artifact), readFileSync(join(directory, 'SHA256SUMS'), 'utf8'), artifact)
    return true
  } catch {
    return false
  }
}

export async function stageServerRelease(
  runtimeDir: string, currentDir: string, version: string, onProgress?: (fraction: number) => void, signal?: AbortSignal,
): Promise<string> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version.')
  const repo = process.env.SOLUS_RELEASE_REPO || 'Ashton-Sidhu/solus'
  const apiBase = process.env.SOLUS_RELEASE_API_BASE || 'https://api.github.com'
  const url = `${apiBase}/repos/${repo}/releases/tags/v${version}`
  const source = createHash('sha256').update(url).digest('hex')
  const artifact = serverArchiveName(process.platform, process.arch)
  const prepared = join(versionsDir(runtimeDir), '.prepared')
  const install = join(prepared, 'install')
  const check = async (dir: string) => {
    assertCompatibleRelease(currentDir, dir, version)
    await runReleaseCommand(nodeBinary(dir), ['--version'])
    signal?.throwIfAborted()
  }
  const cached = hasPreparedArchive(prepared, source, artifact)
  if (cached && existsSync(install)) {
    try {
      await check(install)
      return install
    } catch {
      signal?.throwIfAborted()
    }
  }
  mkdirSync(versionsDir(runtimeDir), { recursive: true })
  const stage = mkdtempSync(join(versionsDir(runtimeDir), '.download-'))
  try {
    if (!cached) await downloadArchive(url, version, artifact, stage, onProgress, signal)
    const archive = join(cached ? prepared : stage, artifact)
    const next = join(stage, 'install')
    mkdirSync(next)
    await runReleaseCommand(...extractCommand(archive, next, process.platform))
    await check(next)
    if (cached) {
      rmSync(install, { recursive: true, force: true })
      renameRetrying(next, install)
    } else {
      writeFileSync(join(stage, 'source'), source)
      rmSync(prepared, { recursive: true, force: true })
      renameRetrying(stage, prepared)
    }
    return install
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

async function downloadArchive(
  url: string, version: string, artifact: string, stage: string, onProgress?: (fraction: number) => void, signal?: AbortSignal,
): Promise<void> {
  const timeout = (ms: number) => signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms)
  const response = await fetch(url, {
    signal: timeout(15_000), headers: { 'user-agent': 'solus-updater' },
  })
  if (!response.ok) throw new Error(`Release lookup failed: HTTP ${response.status}`)
  const release = releaseSchema.parse(await response.json())
  if (release.tag_name !== `v${version}` && release.tag_name !== version) throw new Error('Release version mismatch.')
  const uploaded = release.assets.filter((entry) => entry.state === undefined || entry.state === 'uploaded')
  const asset = uploaded.find((entry) => entry.name === artifact)
  const sums = uploaded.find((entry) => entry.name === 'SHA256SUMS')
  if (!asset || !sums) throw new Error('This release has no server archive for this host.')
  const archive = join(stage, artifact)
  const checksum = join(stage, 'SHA256SUMS')
  const deadline = timeout(120_000)
  await Promise.all([download(asset.browser_download_url, archive, deadline, onProgress), download(sums.browser_download_url, checksum, deadline)])
  verifyArchiveSha256(archive, readFileSync(checksum, 'utf8'), artifact)
}
