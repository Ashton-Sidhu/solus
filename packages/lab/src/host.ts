import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { LINK_CODE_ENV, hostPublicJwkSchema, type MachineKind } from '@solus/contracts/uplink'
import { ORGANIZATION_ID } from './personas'
import { LAB_BUILD_ENTRY } from './build'
import type { LabIssuer } from './issuer'

/**
 * An isolated headless Solus host for the Lab (plan §8.1, §8.8). It boots the built
 * standalone server on a temporary data directory, linked to the Lab issuer by a
 * hand-written link record or by a link code in its environment, so its proxied
 * listener admits only grants and its verifier trusts only the Lab's key. It never
 * sees `~/.solus`.
 */

export interface LabHostOptions {
  /**
   * The kind of machine the host is: a person's own, or a cloud machine of the Lab
   * organization. A cloud machine of the Lab's own issuer that no operator runs
   * (`operatedFor`) is one with managed compute: it boots with no record and a link
   * code in its environment (`SOLUS_LINK_CODE`), as a machine that a compute provider
   * made does (plans/034-one-cloud-machine-kind.md §3). The server enrolls with the
   * code before it listens, then links itself at the address the issuer has for it.
   */
  flavor: MachineKind
  /**
   * The Lab's own issuer, or a real control plane the host should trust instead. Absent
   * with `unregistered`: a real Solus cloud registers the host later (cloud mode).
   */
  issuer?: Pick<LabIssuer, 'issuer' | 'jwksUrl'> & Partial<Pick<LabIssuer, 'issueBootLinkCode' | 'issueEnrolledLink' | 'shareHostWithOrganization'>>
  /** The host id the link names; defaults to the Lab's fixed id. A real cloud names its own. */
  hostId?: string
  /** Path to the standalone server; defaults to `SOLUS_LAB_ENTRY`, then the Lab build (`bun lab build`). */
  entry?: string
  /** Where the temporary data directory is made; must be a temp location. */
  tempRoot?: string
  /**
   * Boot the host as a cloud machine that its operator runs for this organization
   * (plans/034-one-cloud-machine-kind.md §3): the server was started with an
   * organization link code and its own address, so its registration names the
   * organization and no `hasManagedCompute`, and its link has no tunnel. The Lab writes
   * its records by hand. It holds its key, so it acts for the members who reach it and
   * delivers their sessions to the Solus API as their runner
   * (docs/plans/cloud-service-model.md §16). Nobody owns it: members dial its proxied
   * listener with member grants for a cloud machine. Cloud flavor only; the issuer must
   * be the Lab's own.
   */
  operatedFor?: string
  /**
   * Boot the host as alice's own server that she registered, linked, and shared with
   * this organization. It stays a personal host: it holds its key, so it can act for
   * her and for the members who reach it, and her own work stays Local unless she
   * assigns it. Personal flavor only; the issuer must be the Lab's own.
   */
  sharedWith?: string
  /**
   * Boot on an existing data directory instead of a fresh one: how a scenario
   * restarts a host it stopped and proves what survived. Must be a temp location
   * this Lab made earlier.
   */
  dataDir?: string
  /**
   * Boot with no registration and no link record, as a new install does (cloud mode).
   * A signed-in owner then registers it with an enrollment ticket (`uplinkRegister`),
   * or the server enrolls at boot with a link code that `environment` carries.
   */
  unregistered?: boolean
  /** Start the server in its own process group and do not wait for it at exit: `bun lab up` leaves it running. */
  longLived?: boolean
  /** The proxied listener's port; a restarted host with no link record keeps the one it had. */
  tunnelPort?: number
  /** Keep a registered host's directory route valid across a Lab restart. */
  port?: number
  /** More environment for the server, e.g. the `SOLUS_LINK_CODE` that a real control plane gave a machine it made. */
  environment?: NodeJS.ProcessEnv
}

export interface LabHost {
  readonly hostId: string
  readonly flavor: MachineKind
  readonly dataDir: string
  /** The proxied listener: loopback on the wire, never trusted, grants only. */
  readonly tunnelUrl: string
  /** The ordinary listener: a trusted loopback caller is the local owner. */
  readonly localUrl: string
  /** A paired session token the local owner presents to the record API, minted on the host's own keys. */
  localOwnerToken(): Promise<string>
  readonly pid: number
  readonly logPath: string
  /** True when the Lab issuer gave the server a link code in its environment (`SOLUS_LINK_CODE`), as a machine that a compute provider made gets one. */
  readonly enrolledAtBoot: boolean
  /** Ends the process; `{ kill: true }` sends SIGKILL at once, the way a machine dies mid-turn. */
  stop(options?: { kill?: boolean }): Promise<void>
}

/** The Lab runs no tunnel: the connector gets a binary that only waits, never a real `cloudflared`. */
function writeConnectorShim(dataDir: string): void {
  const bin = join(dataDir, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'cloudflared'), '#!/bin/sh\nexec sleep 100000000\n', { mode: 0o755 })
}

const HOST_ID = 'labhostabcdefghi'

/**
 * Every host this Lab process started and has not stopped. A scenario that fails part
 * way may never stop the hosts it booted; when the Lab exits, they end with it. Only
 * these PIDs, never a name match. A long-lived host (`bun lab up`) is not here.
 */
const runningHosts = new Set<ChildProcess>()
process.once('exit', () => {
  for (const child of runningHosts) child.kill('SIGKILL')
})

/** The server's own `auth session create` on the host's data directory: a paired token its keys verify. */
function mintLocalOwnerToken(entry: string, dataDir: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolveToken, reject) => {
    execFile(process.execPath.endsWith('bun') ? 'node' : process.execPath, [entry, 'auth', 'session', 'create', '--data-dir', dataDir, '--json'], { cwd: dataDir, env }, (error, stdout) => {
      if (error) return reject(error)
      resolveToken(z.object({ sessionToken: z.string().min(1) }).parse(JSON.parse(stdout)).sessionToken)
    })
  })
}
const linkFileSchema = z.object({ tunnel: z.object({ proxiedPort: z.number().int().positive() }) })

/** A restarted host must bind the proxied port its link names, or its record would be stale. */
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

/**
 * The records of a host that registered with its own key, as the real registration would
 * have left them: the registration, the link, and the key, so the host's check passes and
 * it can trade a person's token for a delegation. An operator's organization link code
 * with the machine's address gives a registration that names the organization: a cloud
 * machine, whose link is its own address and whose data directory remembers its
 * organization. alice's own code gives a registration that names none: a personal host
 * with a tunnel, which she then shared.
 */
function writeEnrolledRecords(host: { dataDir: string; hostId: string; proxiedPort: number; issuer: LabHostOptions['issuer']; operatedFor?: string; sharedWith?: string }): void {
  const { dataDir, hostId, proxiedPort, issuer } = host
  if (!issuer?.issueEnrolledLink || !issuer.shareHostWithOrganization) throw new Error('A host with its own key needs the Lab issuer')
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const privateJwk = privateKey.export({ format: 'jwk' })
  const publicJwk = hostPublicJwkSchema.parse({ kty: privateJwk.kty, crv: privateJwk.crv, x: privateJwk.x, y: privateJwk.y })
  const enrolled = issuer.issueEnrolledLink(hostId, proxiedPort, publicJwk, host.operatedFor)
  if (host.sharedWith) issuer.shareHostWithOrganization(hostId, host.sharedWith)
  writeFileSync(join(dataDir, 'host-registration.json'), JSON.stringify({ version: 1, registration: enrolled.registration }, null, 2), { mode: 0o600 })
  const tunnel = { hostname: `h-${hostId}.lab.invalid`, proxiedPort }
  // The cloud machine is reached at its own address (`direct`): no tunnel, and no connector token.
  const reach = host.operatedFor ? 'direct' : 'tunnel'
  writeFileSync(join(dataDir, 'host-link.json'), JSON.stringify({ version: 2, hostId, desired: 'linked', tunnel, reach }, null, 2), { mode: 0o600 })
  if (host.operatedFor) writeFileSync(join(dataDir, 'cloud-machine.json'), JSON.stringify({ version: 1, organizationId: host.operatedFor }, null, 2), { mode: 0o600 })
  // The standalone server keeps secrets in files under the data directory.
  const secrets = join(dataDir, 'secrets')
  mkdirSync(secrets, { recursive: true, mode: 0o700 })
  // The Lab runs no tunnel: a personal host's connector gets a token it can never use.
  if (host.sharedWith) writeFileSync(join(secrets, 'uplink-tokens.json'), JSON.stringify({ connectorToken: 'lab-connector-token' }), { mode: 0o600 })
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
  const proxiedPort = options.tunnelPort ?? (restarting ? restartProxiedPort(dataDir) : await freePort())
  const hostId = options.hostId ?? HOST_ID
  const issuer = options.issuer
  if (options.operatedFor && options.flavor !== 'cloud') throw new Error('A machine that an operator runs for an organization is a cloud machine')
  if (options.sharedWith && options.flavor !== 'personal') throw new Error('Only a personal host is shared with an organization')
  // A new cloud machine of the Lab's issuer that no operator runs: the issuer gives it a
  // link code, as the real cloud gives one to a machine that its compute provider made.
  // The ticket is the Lab organization's. The issuer has the machine's address, as the
  // real cloud has it from the provider, so the machine's link is that address, with no tunnel.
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
    // Never the default port, which the developer's own Solus holds.
    SOLUS_TUNNEL_PORT: String(proxiedPort),
    // The host's log stays in its temporary data directory, never the worktree's dev.log.
    SOLUS_DEV_LOG: join(dataDir, 'dev.log'),
    // The owner's homes are the host login's (`~/.claude`, `~/.codex`): an agent profile
    // pull writes there. A Lab host must never write the developer's own.
    HOME: join(dataDir, 'home'),
    CODEX_HOME: join(dataDir, 'home', '.codex'),
    ...options.environment,
  }
  if (restarting) {
    // The record, tokens, and connector shim are already on the directory; the
    // previous process's lock file must go so the wait below sees the new one.
    rmSync(join(dataDir, 'server.lock'), { force: true })
    if (options.sharedWith && issuer?.shareHostWithOrganization) {
      issuer.shareHostWithOrganization(hostId, options.sharedWith)
    }
  } else if (options.unregistered) {
    // No record: the host is registered to no account yet. A link made later runs the
    // shim, never a real `cloudflared` on the PATH.
    writeConnectorShim(dataDir)
  } else if (bootLinkCode) {
    // No record: the server enrolls with the link code in its environment before it
    // listens (plans/034-one-cloud-machine-kind.md §3), so it is a cloud machine from
    // its first moment, and then asks for its link by itself.
    env[LINK_CODE_ENV] = bootLinkCode
    writeConnectorShim(dataDir)
  } else if (options.operatedFor || options.sharedWith) {
    writeEnrolledRecords({ dataDir, hostId, proxiedPort, issuer, operatedFor: options.operatedFor, sharedWith: options.sharedWith })
    writeConnectorShim(dataDir)
  } else {
    // The registration and link records the real cloud would have answered a personal
    // host. No key and no connector token: the host keeps verifying grants, makes no
    // delegation, and reports its tunnel credential missing.
    if (!issuer) throw new Error('A registered Lab host needs an issuer')
    if (options.flavor !== 'personal') throw new Error('A hand-written record names no organization, so it cannot make a cloud machine')
    writeFileSync(linkFile, JSON.stringify({ version: 2, hostId, desired: 'linked', tunnel: { hostname: `h-${hostId}.lab.invalid`, proxiedPort } }, null, 2), { mode: 0o600 })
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
  const logDir = join(dataDir, 'lab')
  mkdirSync(logDir, { recursive: true })
  const logPath = join(logDir, 'host.log')
  const output = openSync(logPath, 'w')
  // The host writes `<cwd>/dev.log` in development and truncates it on boot: its
  // working directory is the temp data directory, never the worktree.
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
  await waitFor(async () => {
    try { return (await fetch(`${tunnelUrl}/health`)).ok } catch { return false }
  }, 30_000, 'the proxied listener to answer /health')
  if (enrolledAtBoot) {
    // A cloud machine links itself after its boot check: the link record is its own proof that it did.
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
      // Only the PID this Lab started, never a name match.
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
