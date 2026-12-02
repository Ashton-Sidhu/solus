import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import type { SetupCloneProjectRequest, SetupStatusEvent } from '@solus/contracts/types'
import { ClientEventRegistry } from '@solus/server/transport/events/client-event-registry'
import { HostEventPublisher } from '@solus/server/transport/events/host-event-publisher'
import { registerSetupHandlers } from '@solus/server/transport/handlers/setup-handlers'
import { SolusServer } from '@solus/server/transport/server'
import { TEST_HANDLER_CTX } from './helpers/handler-ctx'
import { installTestIdentities } from './helpers/acting-identities'

const https = 'https://github.com/example/site.git'
const ssh = 'git@github.com:example/site.git'
const httpsFailure = "fatal: could not read Username for 'https://github.com': terminal prompts disabled"
const sshFailure = 'git@github.com: Permission denied (publickey).'
const ordinaryFailure = "fatal: repository 'https://github.com/example/site.git/' not found"

installTestIdentities()

describe('GitHub clone protocol retry through setupCloneProject', () => {
  let root: string
  let server: SolusServer
  let attempts: { url: string; args: string[]; token: string | undefined; sshCommand: string | undefined; wasPartial: boolean }[]
  let failures: string[]
  let statuses: SetupStatusEvent[]
  let registered: string[]
  let leavesPartial: boolean
  let abort: AbortController
  let cancelDuringClone: boolean

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'solus-github-clone-'))
    server = new SolusServer()
    attempts = []
    failures = []
    statuses = []
    registered = []
    leavesPartial = false
    abort = new AbortController()
    cancelDuringClone = false
    const events = new HostEventPublisher(new ClientEventRegistry())
    events.observe((event) => {
      if (event.type === 'setup.statusChanged') statuses.push(event.payload)
    })
    registerSetupHandlers(server, {
      projectsRoot: () => root,
      registerProject: async (path) => { registered.push(path); return 'local:site' },
      loadGithubToken: async () => null,
      events,
      spawnProcess: (_file, args, options) => {
        const url = args.at(-2)!
        const target = join(String(options?.cwd), args.at(-1)!)
        const partial = join(target, 'partial')
        const failure = failures[attempts.length]
        attempts.push({ url, args, token: options?.env?.SOLUS_GIT_TOKEN, sshCommand: options?.env?.GIT_SSH_COMMAND, wasPartial: existsSync(partial) })

        const child = new ChildProcess()
        const stderr = new PassThrough()
        Object.defineProperty(child, 'stdout', { value: new PassThrough() })
        Object.defineProperty(child, 'stderr', { value: stderr })
        queueMicrotask(() => {
          if (failure) {
            if (leavesPartial) {
              mkdirSync(target, { recursive: true })
              writeFileSync(partial, 'files from the failed clone')
            }
            stderr.write(failure)
            if (cancelDuringClone) abort.abort()
          } else {
            mkdirSync(join(target, '.git'), { recursive: true })
            writeFileSync(join(target, '.git', 'config'), `[remote "origin"]\n\turl = ${url}\n`)
          }
          child.emit('close', failure ? 128 : 0, null)
        })
        return child
      },
    })
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const clone = (request: Partial<SetupCloneProjectRequest> = {}) =>
    server.handle('setupCloneProject', [{ cloneUrl: https, ...request }], { ...TEST_HANDLER_CTX, abortSignal: abort.signal })

  test('automatic GitHub HTTPS retries over SSH, clears its own partial folder, and keeps SSH as origin', async () => {
    failures = [httpsFailure]
    leavesPartial = true

    const result = await clone({ partialClone: true })

    const path = join(root, 'site')
    expect(result).toEqual({ path, projectKey: 'local:site', auth: 'ssh' })
    expect(registered).toEqual([path])
    expect(attempts.map(({ url, wasPartial }) => [url, wasPartial])).toEqual([[https, false], [ssh, false]])
    for (const { args } of attempts) expect(args).toContain('--filter=blob:none')
    expect(attempts[1]?.sshCommand).toContain('BatchMode=yes')
    expect(readFileSync(join(path, '.git', 'config'), 'utf8')).toContain(`url = ${ssh}`)
    expect(statuses.map(({ status }) => status)).toEqual(['running', 'running', 'done'])
  })

  test('automatic GitHub HTTPS needs only one attempt if HTTPS works', async () => {
    expect(await clone()).toMatchObject({ auth: 'anonymous' })
    expect(attempts.map(({ url }) => url)).toEqual([https])
  })

  test('a cancellation stops the clone before a second attempt', async () => {
    failures = [httpsFailure]
    cancelDuringClone = true
    await expect(clone()).rejects.toThrow()
    expect(attempts.map(({ url }) => url)).toEqual([https])
  })

  test('the final error and failed status contain both attempts in order', async () => {
    failures = ["fatal: unable to access 'https://github.com/example/site.git/': The requested URL returned error: 401", sshFailure]

    await expect(clone()).rejects.toThrow(/HTTPS clone failed[\s\S]*401[\s\S]*SSH clone failed[\s\S]*Permission denied/)
    expect(attempts.map(({ url }) => url)).toEqual([https, ssh])
    expect(statuses.map(({ status }) => status)).toEqual(['running', 'running', 'failed'])
    expect(statuses.at(-1)?.error).toMatch(/HTTPS clone failed[\s\S]*401[\s\S]*SSH clone failed[\s\S]*Permission denied/)
    expect(registered).toEqual([])
  })

  test.each([
    ordinaryFailure,
    "fatal: unable to access 'https://github.com/example/site.git/': The requested URL returned error: 403",
    "fatal: unable to access 'https://github.com/example/site.git/': Could not resolve host: github.com",
    'fatal: unable to create local file: Permission denied',
  ])('keeps an ordinary Git error after one attempt (%s)', async (failure) => {
    failures = [failure]
    await expect(clone()).rejects.toThrow(failure)
    expect(attempts.map(({ url }) => url)).toEqual([https])
    expect(statuses.map(({ status }) => status)).toEqual(['running', 'failed'])
  })

  test.each([
    { protocol: 'https', url: https, failure: httpsFailure },
    { protocol: 'ssh', url: ssh, failure: sshFailure },
  ] as const)('uses explicit $protocol only', async ({ protocol, url, failure }) => {
    failures = [failure]
    await expect(clone({ protocol })).rejects.toThrow(failure)
    expect(attempts.map((attempt) => attempt.url)).toEqual([url])
  })

  test('a delegated token uses HTTPS even when the URL is SSH', async () => {
    failures = [httpsFailure]
    await expect(clone({ cloneUrl: ssh, credential: { accessToken: 'fixture-token', login: 'fixture-user' } })).rejects.toThrow(httpsFailure)
    expect(attempts.map(({ url, token, sshCommand }) => ({ url, token, sshCommand }))).toEqual([
      { url: https, token: 'fixture-token', sshCommand: undefined },
    ])
    expect(attempts[0]?.args.join(' ')).not.toContain('fixture-token')
  })

  test('a member never retries using host SSH', async () => {
    failures = [httpsFailure]
    const principal = {
      kind: 'org-member', userId: 'user_clone_test', organizationId: 'org-1', organizationRole: 'member',
      teamIds: [], hostKind: 'cloud', displayName: 'Member', deviceId: 'test', deviceLabel: 'Test', expiresAt: Date.now() + 60_000,
    } as const
    await expect(server.handle('setupCloneProject', [{ cloneUrl: ssh }], { ...TEST_HANDLER_CTX, principal })).rejects.toThrow()
    expect(attempts.map(({ url, sshCommand }) => [url, sshCommand])).toEqual([[https, undefined]])
  })

  test.each([
    [ssh, ssh, https],
    ['https://github.com.example.com/example/site.git', 'git@github.com.example.com:example/site.git', 'https://github.com.example.com/example/site.git'],
  ])('retains SSH-first ordering for %s', async (cloneUrl, first, second) => {
    failures = [sshFailure, httpsFailure]
    await expect(clone({ cloneUrl })).rejects.toThrow(httpsFailure)
    expect(attempts.map(({ url }) => url)).toEqual([first, second])
  })

  test('a retry leaves a pre-existing destination and its files in place', async () => {
    const destination = join(root, 'existing')
    mkdirSync(destination)
    failures = [httpsFailure]
    leavesPartial = true

    await expect(clone({ destination })).rejects.toThrow('The folder already existed')

    expect(attempts.map(({ url }) => url)).toEqual([https])
    expect(readFileSync(join(destination, 'partial'), 'utf8')).toBe('files from the failed clone')
    expect(registered).toEqual([])
  })
})
