import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { LINK_CODE_ENV, hostPublicJwkSchema, type HostRegistrationRequest, type MachineKind } from '@solus/contracts/uplink'
import { ORGANIZATION_ID } from './personas'
import { LAB_BUILD_ENTRY } from './build'
import type { LabIssuer } from './issuer'


export interface LabHostOptions {
  flavor: MachineKind
  issuer?: Pick<LabIssuer, 'issuer' | 'jwksUrl'> & Partial<Pick<LabIssuer, 'issueBootLinkCode' | 'issueEnrolledLink' | 'shareHostWithOrganization'>>
  hostId?: string
  entry?: string
  tempRoot?: string
  operatedFor?: string
  sharedWith?: string
  dataDir?: string
  unregistered?: boolean
  accountRegistration?: HostRegistrationRequest
  longLived?: boolean
  tunnelPort?: number
  port?: number
  environment?: NodeJS.ProcessEnv
}

export interface LabHost {
  readonly hostId: string
  readonly flavor: MachineKind
  readonly dataDir: string
  readonly tunnelUrl: string
  readonly localUrl: string
  localOwnerToken(): Promise<string>
  readonly pid: number
  readonly logPath: string
  readonly enrolledAtBoot: boolean
  stop(options?: { kill?: boolean }): Promise<void>
}

function writeConnectorShim(dataDir: string): void {
  const bin = join(dataDir, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'cloudflared'), '#!/bin/sh\nexec sleep 100000000\n', { mode: 0o755 })
}

const HOST_ID = 'labhostabcdefghi'

const runningHosts = new Set<ChildProcess>()
process.once('exit', () => {
  for (const child of runningHosts) child.kill('SIGKILL')
})

function mintLocalOwnerToken(entry: string, dataDir: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolveToken, reject) => {
    execFile(process.execPath.endsWith('bun') ? 'node' : process.execPath, [entry, 'auth', 'session', 'create', '--data-dir', dataDir, '--json'], { cwd: dataDir, env }, (error, stdout) => {
      if (error) return reject(error)
      resolveToken(z.object({ sessionToken: z.string().min(1) }).parse(JSON.parse(stdout)).sessionToken)
    })
  })
}
const linkFileSchema = z.object({ tunnel: z.object({ proxiedPort: z.number().int().positive() }) })

function restartProxiedPort(dataDir: string): number {
  const parsed = linkFileSchema.safeParse(JSON.parse(readFileSync(join(dataDir, 'host-link.json'), 'utf8')))
  if (!parsed.success) throw new Error(`The Lab cannot restart a host without a link record in ${dataDir}`)
  return parsed.data.tunnel.proxiedPort
}
const lockFileSchema = z.object({ port: z.number().int().positive(), host: z.string() })
const addressSchema = z.object({ port: z.number().int().positive() })

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = addressSchema.safeParse(server.address())
      server.close(() => resolvePort(address.success ? address.data.port : 0))
    })
  })
}

function assertTemporary(dir: string): void {
  const roots = [tmpdir(), resolve(process.cwd(), '.solus-local')]
  if (!roots.some((root) => dir.startsWith(root))) {
    throw new Error(`The Lab refuses a data directory outside a temp location: ${dir}`)
  }
}

async function waitFor(check: () => Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

function writeEnrolledRecords(host: { dataDir: string; hostId: string; proxiedPort: number; issuer: LabHostOptions['issuer']; operatedFor?: string; sharedWith?: string }): void {
  const { dataDir, hostId, proxiedPort, issuer } = host
  if (!issuer?.issueEnrolledLink || !issuer.shareHostWithOrganization) throw new Error('A host with its own key needs the Lab issuer')
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const privateJwk = privateKey.export({ format: 'jwk' })
  const publicJwk = hostPublicJwkSchema.parse({ kty: privateJwk.kty, crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y })
  const enrolled = issuer.issueEnrolledLink(hostId, proxiedPort, publicJwk, host.operatedFor)
  if (host.sharedWith) issuer.shareHostWithOrganization(hostId, host.sharedWith)
  writeFileSync(join(dataDir, 'host-registration.json'), JSON.stringify({ version: 1, registration: enrolled.registration }, null, 2), { mode: 0o600 })
  if (host.operatedFor) {
    const tunnel = { hostname: `h-${hostId}.lab.invalid`, proxiedPort }
    writeFileSync(join(dataDir, 'host-link.json'), JSON.stringify({ version: 2, hostId, desired: 'linked', tunnel, reach: 'direct' }), { mode: 0o600 })
    writeFileSync(join(dataDir, 'cloud-machine.json'), JSON.stringify({ version: 1, organizationId: host.operatedFor }), { mode: 0o600 })
  }
  const secrets = join(dataDir, 'secrets')
  mkdirSync(secrets, { recursive: true, mode: 0o700 })
  writeFileSync(join(secrets, 'host-credential.json'), JSON.stringify({ version: 1, clientId: enrolled.oauthClient.clientId, generation: enrolled.registration.generation, privateJwk }), { mode: 0o600 })
}

export async function bootLabHost(options: LabHostOptions): Promise<LabHost> {
  const entry = options.entry ?? process.env.SOLUS_LAB_ENTRY ?? LAB_BUILD_ENTRY
  if (!existsSync(entry)) throw new Error(`No standalone build at ${entry}; run \`bun lab build\` first.`)
  const tempRoot = options.tempRoot ?? tmpdir()
  const restarting = options.dataDir !== undefined
  const dataDir = options.dataDir ?? mkdtempSync(join(tempRoot, `solus-lab-${options.flavor}-`))
  assertTemporary(dataDir)
  if (restarting && !existsSync(join(dataDir, 'server.lock')) && !existsSync(join(dataDir, 'solus.db'))) {
    throw new Error(`The Lab refuses to restart on a data directory no host used: ${dataDir}`)
  }
  const proxiedPort = options.tunnelPort ?? (restarting && existsSync(join(dataDir, 'host-link.json')) ? restartProxiedPort(dataDir) : await freePort())
  const hostId = options.hostId ?? HOST_ID
  const issuer = options.issuer
  if (options.operatedFor && options.flavor !== 'cloud') throw new Error('A machine that an operator runs for an organization is a cloud machine')
  if (options.sharedWith && options.flavor !== 'personal') throw new Error('Only a personal host is shared with an organization')
  const bootLinkCode = !restarting && !options.unregistered && options.flavor === 'cloud' && !options.operatedFor
    ? issuer?.issueBootLinkCode?.({ hostId, organizationId: ORGANIZATION_ID, address: `https://h-${hostId}.lab.invalid`, hasManagedCompute: true }) ?? null
    : null
  const enrolledAtBoot = bootLinkCode !== null
  const registrationFile = join(dataDir, 'host-registration.json')
  const linkFile = join(dataDir, 'host-link.json')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SOLUS_DATA_DIR: dataDir,
    // A test host never writes the developer's keychain.
    SOLUS_SECRET_STORE: 'file',
    SOLUS_PORT: String(options.port ?? 0),
    SOLUS_NO_LAN_DISCOVERY: '1',
    SOLUS_TUNNEL_PORT: String(proxiedPort),
    SOLUS_DEV_LOG: join(dataDir, 'dev.log'),
    HOME: join(dataDir, 'home'),
    CODEX_HOME: join(dataDir, 'home', '.codex'),
    ...options.environment,
  }
  if (restarting) {
    rmSync(join(dataDir, 'server.lock'), { force: true })
    if (options.sharedWith && issuer?.shareHostWithOrganization) {
      issuer.shareHostWithOrganization(hostId, options.sharedWith)
    }
  } else if (options.unregistered) {
    writeConnectorShim(dataDir)
  } else if (bootLinkCode) {
    env[LINK_CODE_ENV] = bootLinkCode
    writeConnectorShim(dataDir)
  } else if (options.operatedFor || options.sharedWith) {
    writeEnrolledRecords({ dataDir, hostId, proxiedPort, issuer, operatedFor: options.operatedFor, sharedWith: options.sharedWith })
    writeConnectorShim(dataDir)
  } else {
    if (!issuer) throw new Error('A registered Lab host needs an issuer')
    if (options.flavor !== 'personal') throw new Error('A hand-written record names no organization, so it cannot make a cloud machine')
    writeFileSync(registrationFile, JSON.stringify({
      version: 1,
      registration: {
        hostId,
        issuer: issuer.issuer,
        jwksUrl: issuer.jwksUrl,
        directoryUrl: issuer.issuer,
        generation: 1,
      },
    }, null, 2), { mode: 0o600 })
  }
  mkdirSync(join(dataDir, 'home'), { recursive: true })
  if (options.accountRegistration) {
    const input = JSON.stringify(options.accountRegistration)
    await new Promise<void>((done, reject) => {
      const child = execFile('bun', [join(import.meta.dirname, 'register-desktop-identity.ts')], { cwd: dataDir, env }, (err) => err ? reject(err) : done())
      child.stdin?.on('error', reject)
      child.stdin?.end(input)
    })
  }
  const logDir = join(dataDir, 'lab')
  mkdirSync(logDir, { recursive: true })
  const logPath = join(logDir, 'host.log')
  const output = openSync(logPath, 'w')
  const child: ChildProcess = spawn(process.execPath.endsWith('bun') ? 'node' : process.execPath, [entry, '--data-dir', dataDir], {
    cwd: dataDir,
    env,
    stdio: ['ignore', output, output],
    detached: options.longLived ?? false,
  })
  const pid = child.pid
  if (!pid) throw new Error('The Lab host did not start')
  if (options.longLived) child.unref()
  let exited = false
  if (!options.longLived) runningHosts.add(child)
  child.once('exit', () => { exited = true; runningHosts.delete(child) })

  const lockFile = join(dataDir, 'server.lock')
  await waitFor(async () => existsSync(lockFile), 30_000, 'the host lock file')
  const lock = lockFileSchema.parse(JSON.parse(readFileSync(lockFile, 'utf8')))
  const localUrl = `http://127.0.0.1:${lock.port}`
  const tunnelUrl = `http://127.0.0.1:${proxiedPort}`
  await waitFor(async () => {
    try { return (await fetch(`${localUrl}/health`)).ok } catch { return false }
  }, 30_000, 'the host to answer /health')
  if (options.flavor === 'cloud') {
    await waitFor(async () => {
      try { return (await fetch(`${tunnelUrl}/health`)).ok } catch { return false }
    }, 30_000, 'the cloud machine listener to answer /health')
  }
  if (enrolledAtBoot) {
    await waitFor(async () => existsSync(linkFile), 30_000, 'the host to link itself')
  }

  return {
    hostId,
    flavor: options.flavor,
    dataDir,
    tunnelUrl,
    localUrl,
    localOwnerToken: () => mintLocalOwnerToken(entry, dataDir, env),
    pid,
    logPath,
    enrolledAtBoot,
    stop: async (stopOptions) => {
      if (exited) return
      if (stopOptions?.kill) {
        child.kill('SIGKILL')
        await new Promise<void>((r) => child.once('exit', () => r()))
        return
      }
      child.kill('SIGTERM')
      await Promise.race([
        new Promise<void>((r) => child.once('exit', () => r())),
        new Promise<void>((r) => setTimeout(r, 10_000)),
      ])
      if (!exited) child.kill('SIGKILL')
    },
  }
}
