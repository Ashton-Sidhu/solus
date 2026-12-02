import { afterAll, beforeEach, describe, expect, jest, mock, spyOn, test } from 'bun:test'
import { EventEmitter, once } from 'events'
import { existsSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { isAbsolute, join } from 'path'
import { PassThrough } from 'stream'

/** A CLI that runs until its process group is stopped, like a clone of a very large repository. */
const HANGS = Symbol('hangs')
const CLI_PID = 4242
const replies: Array<string | Error | typeof HANGS> = []
const calls: string[][] = []
const environments: NodeJS.ProcessEnv[] = []
const directories: string[] = []
const groups: boolean[] = []
let running: ReturnType<typeof fakeCli> | null = null
let cliStarted = () => {}

function fakeCli() {
  const child = Object.assign(new EventEmitter(), { pid: CLI_PID, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true })
  return child
}

function finish(child: ReturnType<typeof fakeCli>, code: number, stdout = '', stderr = '') {
  child.stdout.end(stdout)
  child.stderr.end(stderr)
  // Like a real process: `close` comes after the output, and needs no timer (the time-limit test fakes them).
  void Promise.all([once(child.stdout, 'end'), once(child.stderr, 'end')]).then(() => child.emit('close', code))
}

mock.module('child_process', () => ({
  spawn: (_file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; detached?: boolean }) => {
    calls.push(args)
    environments.push(options.env)
    groups.push(options.detached === true)
    expect(isAbsolute(options.cwd)).toBe(true)
    expect(options.cwd).not.toBe(process.cwd())
    expect(readdirSync(options.cwd)).toEqual([])
    directories.push(options.cwd)
    const child = fakeCli()
    const reply = replies.shift()
    if (reply === HANGS) { running = child; cliStarted() }
    else if (reply instanceof Error) finish(child, 1, '', reply.message)
    else finish(child, 0, reply ?? '')
    return child
  },
}))
mock.module('@solus/server/cli-env', () => ({ launchProcess: (file: string, args: readonly string[], extra?: NodeJS.ProcessEnv) => ({ file, args: [...args], env: { ...extra } }) }))
mock.module('@solus/server/analytics', () => ({ captureServerEvent: () => {} }))
mock.module('@solus/server/logger', () => ({ createLogger: () => ({ warn() {}, info() {}, error() {} }) }))
const { listInstalledSkills, removeSkill, installSkill } = await import('@solus/server/skills/skills-cli')
const installed = JSON.stringify([{ name: 'design', path: '/sandbox/skills/design', agents: ['Claude Code', 'Codex'], source: 'owner/skills' }])
beforeEach(() => { replies.length = 0; calls.length = 0; directories.length = 0; environments.length = 0; groups.length = 0; running = null })
afterAll(() => mock.restore())

describe('a member\'s skills on a shared host', () => {
  const member = { claudeHome: '/seats/claude/alice', codexHome: '/seats/codex/alice', antigravityHome: '/seats/antigravity/alice' }

  test('install, list, and remove all act on the member\'s seats, never the host home', async () => {
    // WHY: a member's agent reads skills from their seat (CLAUDE_CONFIG_DIR and
    // CODEX_HOME); a skill in the host's ~/.claude is invisible to it and
    // reaches every other person on the host.
    replies.push('', installed, installed, '', '[]')
    expect((await installSkill('owner/skills@design', ['claude-code', 'codex'], member)).ok).toBe(true)
    expect(await listInstalledSkills(member)).toEqual({ ok: true, skills: JSON.parse(installed), scope: 'member' })
    expect((await removeSkill('design', member)).ok).toBe(true)
    for (const env of environments) {
      expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: member.claudeHome, CODEX_HOME: member.codexHome, HOME: member.claudeHome })
    }
    // Plain files in each seat: a link would point at a store outside it.
    expect(calls[0]).toEqual(['-y', 'skills', 'add', 'owner/skills', '-s', 'design', '-g', '-y', '--copy', '-a', 'claude-code', '-a', 'codex'])
  })

  test('a skill reaches the member\'s Antigravity profile, where their agy reads it', async () => {
    // WHY: the CLI installs Antigravity skills into `~/.gemini/config/skills`, and a
    // member's CLI runs with their Claude seat as HOME; without the link the skill
    // would land beside their Claude seat, where no agy reads.
    const root = mkdtempSync(join(tmpdir(), 'skills-agy-'))
    try {
      const seat = { claudeHome: join(root, 'claude'), codexHome: join(root, 'codex'), antigravityHome: join(root, 'antigravity') }
      replies.push('')
      expect((await installSkill('owner/skills@design', ['claude-code', 'antigravity'], seat)).ok).toBe(true)
      expect(calls[0]).toEqual(['-y', 'skills', 'add', 'owner/skills', '-s', 'design', '-g', '-y', '--copy', '-a', 'claude-code', '-a', 'antigravity-cli'])
      expect(readlinkSync(join(seat.claudeHome, '.gemini'))).toBe(seat.antigravityHome)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('the host owner keeps the host\'s own homes', async () => {
    replies.push(installed)
    await listInstalledSkills()
    expect(environments[0].CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(environments[0].HOME).toBeUndefined()
  })
})

describe('global skill management', () => {
  test('all global commands use disposable directories and clean up after success or failure', async () => {
    replies.push(installed, '', installed, '', '[]', new Error('offline'))
    expect((await listInstalledSkills()).ok).toBe(true)
    expect((await installSkill('owner/skills@design', ['claude-code', 'codex'])).ok).toBe(true)
    expect(calls[1]).toEqual(['-y', 'skills', 'add', 'owner/skills', '-s', 'design', '-g', '-y', '-a', 'claude-code', '-a', 'codex'])
    expect((await removeSkill('design')).ok).toBe(true)
    expect((await listInstalledSkills()).ok).toBe(false)
    expect(directories).toHaveLength(6)
    expect(new Set(directories).size).toBe(6)
    for (const directory of directories) expect(existsSync(directory)).toBe(false)
  })
  test('an install that runs past the time limit stops the whole CLI process group and says why', async () => {
    // WHY: the CLI clones the whole repository of a skill under `npm exec`. Stopping only
    // `npm exec` left the clone downloading gigabytes with no owner, and the bare
    // "Command failed" message did not tell the person that the time limit stopped it.
    jest.useFakeTimers()
    const signals: Array<[number, string]> = []
    const kill = spyOn(process, 'kill').mockImplementation(((pid: number, signal: string) => {
      signals.push([pid, signal])
      if (pid === -CLI_PID && signal === 'SIGTERM' && running) finish(running, 143)
      return true
    }) as typeof process.kill)
    try {
      const started = new Promise<void>((resolve) => { cliStarted = resolve })
      replies.push(HANGS)
      const install = installSkill('owner/huge@video', ['claude-code'])
      await started
      jest.advanceTimersByTime(9 * 60_000)
      expect(signals).toEqual([])
      jest.advanceTimersByTime(60_000)
      const result = await install
      expect(groups).toEqual([true])
      expect(signals).toEqual([[-CLI_PID, 'SIGTERM']])
      expect(result).toEqual({ ok: false, agents: ['claude-code'], error: 'The skills CLI did not finish in 10 minutes, so Solus stopped it.' })
    } finally {
      kill.mockRestore()
      jest.useRealTimers()
    }
  })
  test('a provider the CLI has no agent for is left out, and Antigravity installs as antigravity-cli', async () => {
    replies.push('')
    expect((await installSkill('owner/skills@design', ['codex', 'replay', 'antigravity'])).ok).toBe(true)
    expect(calls[0]).toEqual(['-y', 'skills', 'add', 'owner/skills', '-s', 'design', '-g', '-y', '-a', 'codex', '-a', 'antigravity-cli'])
  })
  test('lists the global scope and preserves provider and source information', async () => {
    replies.push(installed)
    expect(await listInstalledSkills()).toEqual({ ok: true, skills: JSON.parse(installed), scope: 'host' })
    expect(calls[0]).toEqual(['-y', 'skills', 'list', '-g', '--json'])
  })
  test('a skill whose folder is gone does not hide the skills that are installed', async () => {
    const missing = { name: 'deslop', path: null, scope: 'global', agents: [], source: 'cursor/plugins', status: 'missing' }
    replies.push(JSON.stringify([...JSON.parse(installed), missing]))
    expect(await listInstalledSkills()).toEqual({ ok: true, skills: JSON.parse(installed), scope: 'host' })
  })
  test('does not present a CLI failure or invalid inventory as an empty list', async () => {
    replies.push(new Error('offline'), 'not json')
    expect((await listInstalledSkills()).ok).toBe(false)
    expect((await listInstalledSkills()).ok).toBe(false)
  })
  test('rejects options, paths, and absent skills without removing anything', async () => {
    for (const name of ['--all', '../design', 'design/child', '..', '']) {
      expect((await removeSkill(name)).ok).toBe(false)
    }
    expect(calls).toHaveLength(0)
    replies.push('[]')
    expect((await removeSkill('missing')).ok).toBe(false)
    expect(calls).toHaveLength(1)
  })
  test('removes only the named global skill and checks that removal succeeded', async () => {
    replies.push(installed, '', '[]')
    expect(await removeSkill('design')).toEqual({ ok: true })
    expect(calls[1]).toEqual(['-y', 'skills', 'remove', 'design', '-g', '-y'])
  })
  test('reports partial removal even when the CLI exits successfully', async () => {
    replies.push(installed, '', installed)
    expect((await removeSkill('design')).ok).toBe(false)
  })
})
