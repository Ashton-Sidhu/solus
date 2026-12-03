import { expect, test } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { AgentSoftware, type AgentSoftwareOptions } from '@solus/server/updates/agent-software'
import { CodexSoftwareAdapter } from '@solus/server/updates/codex-software-adapter'

const prefix = 'C:\\Users\\İda\\Custom npm'
const packageRoot = win32.join(prefix, 'node_modules', '@openai', 'codex')
const shim = win32.join(prefix, 'codex.cmd')
const launcher = win32.join(packageRoot, 'bin', 'codex.js')
const vendor = (root: string, arch: string) => win32.join(root, 'vendor', `${arch}-pc-windows-msvc`, 'bin', 'codex.exe')

function fixture(arch: 'x64' | 'arm64' = 'x64') {
  const platformPackage = `@openai/codex-win32-${arch}`
  const platformRoot = win32.join(packageRoot, 'node_modules', platformPackage)
  const binary = vendor(platformRoot, arch === 'x64' ? 'x86_64' : 'aarch64')
  const files = new Map<string, string>()
  const key = (path: string) => win32.normalize(path).toLowerCase()
  const write = (path: string, data: string = '') => files.set(key(path), data)
  write(binary)
  write(launcher)
  write(shim, 'SET "dp0=%~dp0"\r\nendLocal & "%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n')
  write(win32.join(packageRoot, 'package.json'), JSON.stringify({
    name: '@openai/codex', version: '1.0.0', bin: { codex: 'bin/codex.js' },
    optionalDependencies: { [platformPackage]: `npm:@openai/codex@1.0.0-win32-${arch}` },
  }))
  write(win32.join(platformRoot, 'package.json'), JSON.stringify({ name: '@openai/codex', version: `1.0.0-win32-${arch}` }))
  const adapter = new CodexSoftwareAdapter({ platform: 'win32', installationFiles: {
    realFile: (path) => files.has(key(path)) ? win32.normalize(path) : null,
    read: (path) => files.get(key(path)) ?? null,
  } })
  return { adapter, binary, write, remove: (path: string) => files.delete(key(path)) }
}

test.each(['x64', 'arm64'] as const)('recognizes the global npm prefix for %s', (arch) => {
  const { adapter, binary } = fixture(arch)
  const mixedCase = binary.replace('node_modules', 'NODE_MODULES').replaceAll('\\', '/')
  expect(adapter.detectInstallation(mixedCase, mixedCase)).toMatchObject({ method: 'npm', npmPrefix: prefix })
})

test.each([
  ['missing root shim', (f: ReturnType<typeof fixture>) => f.remove(shim)],
  ['missing package manifest', (f: ReturnType<typeof fixture>) => f.remove(win32.join(packageRoot, 'package.json'))],
  ['unrelated root shim', (f: ReturnType<typeof fixture>) => f.write(shim, '"C:\\Other\\codex.exe" %*')],
  ['project-local shim', (f: ReturnType<typeof fixture>) => f.write(win32.join(prefix, 'node_modules', '.bin', 'codex.cmd'))],
  ['unrelated package', (f: ReturnType<typeof fixture>) => f.write(win32.join(packageRoot, 'package.json'), '{"name":"other","bin":{"codex":"bin/codex.js"}}')],
  ['mismatched platform version', (f: ReturnType<typeof fixture>) => f.write(win32.join(win32.dirname(f.binary), '..', '..', '..', 'package.json'), '{"name":"@openai/codex","version":"0.9.0-win32-x64"}')],
] as const)('%s cannot authorize an in-place update', (_name, change) => {
  const f = fixture()
  change(f)
  expect(f.adapter.detectInstallation(f.binary, f.binary)).toMatchObject({ method: 'external' })
})

test('a changed shim blocks the update after waiting for Codex to become idle', async () => {
  const root = await mkdtemp(join(tmpdir(), 'solus-codex-npm-'))
  const { adapter, binary, remove } = fixture()
  const software = new AgentSoftware(adapter, {
    root,
    existingBinary: () => binary,
    version: async () => '1.0.0',
    npmView: async () => '"2.0.0"',
    download: async () => { throw new Error('Unexpected native download') },
    npmInstall: async () => { throw new Error('Unexpected npm install') },
    activate: async (update) => {
      expect(update.inPlace).toBe(true)
      remove(shim)
      await update.select()
    },
  })
  try {
    await expect(software.install()).rejects.toThrow('The Codex installation changed')
    expect(software.status.update?.phase).toBe('failed')
    expect(software.status.installation?.canUpdate).toBe(false)
    expect(await readdir(root)).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the provider update uses the owning prefix and keeps the existing selection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'solus-codex-npm-'))
  const { adapter, binary } = fixture()
  let current = '1.0.0'
  let allowed = false
  let versionReads = 0
  const commands: string[][] = []
  const options: AgentSoftwareOptions = {
    root,
    existingBinary: () => binary,
    automatic: () => true,
    canInstall: () => allowed,
    version: async (path) => { expect(path).toBe(binary); versionReads++; return current },
    npmView: async (spec) => { expect(spec).toBe('@openai/codex@latest'); return '"2.0.0"' },
    npmInstall: async (args) => {
      commands.push(args)
      const readsBeforeCheck = versionReads
      await software.check()
      expect(versionReads).toBe(readsBeforeCheck)
      current = '2.0.0'
    },
  }
  const software = new AgentSoftware(adapter, options)
  try {
    await software.check()
    expect(software.status.installation).toMatchObject({ path: binary, method: 'npm', source: 'npm', managed: false, automatic: false, canUpdate: true })
    await expect(software.install()).rejects.toThrow('not allowed')
    allowed = true
    await software.check()
    expect(commands).toEqual([])
    await software.install()
    expect(commands).toEqual([['install', '--global', '--prefix', prefix, '@openai/codex@2.0.0']])
    expect(software.status.installedVersion).toBe('2.0.0')
    expect(software.status.check.kind).toBe('up-to-date')
    expect(software.status.update?.phase).toBe('succeeded')
    expect(await readdir(root)).toEqual([])
  } finally { await rm(root, { recursive: true, force: true }) }
})
