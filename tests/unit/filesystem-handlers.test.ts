import { describe, expect, mock, test } from 'bun:test'
import type { IpcContext } from '@solus/contracts/types'
import { expandHome } from '@solus/server/files/host-path'

describe('filesystem handler paths', () => {
  test('expands home shorthand with the browsed host separator', () => {
    expect(expandHome('~/code', '/home/solus', 'linux')).toBe('/home/solus/code')
    expect(expandHome('~\\code', String.raw`C:\Users\solus`, 'win32')).toBe(
      String.raw`C:\Users\solus\code`,
    )
    expect(expandHome('~/code', String.raw`C:\Users\solus`, 'win32')).toBe(
      String.raw`C:\Users\solus\code`,
    )
  })

  test('does not interpret a backslash as a home separator on POSIX', () => {
    expect(expandHome('~\\code', '/home/solus', 'linux')).not.toBe('/home/solus/code')
  })
})

describe('file pane handlers on every host', () => {
  test('browses a deep folder and opens a file with its size through the host RPC', async () => {
    const { DatabaseSync } = await import('./helpers/bun-sqlite')
    mock.module('node:sqlite', () => ({ DatabaseSync }))
    const { mkdir, mkdtemp, realpath, rm, writeFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join, relative } = await import('node:path')
    const { registerFilesystemHandlers } = await import('@solus/server/transport/handlers/filesystem-handlers')
    const { INTERNAL_HANDLER_CTX, SolusServer } = await import('@solus/server/transport/server')
    const server = new SolusServer()
    registerFilesystemHandlers(server)
    const sandbox = await mkdtemp(join(tmpdir(), 'solus-deep-files-'))
    try {
      const root = await realpath(sandbox)
      const segment = 'directory-'.repeat(18)
      const deep = join(root, segment, segment, segment)
      const path = join(deep, 'notes.txt')
      await mkdir(deep, { recursive: true })
      await writeFile(path, 'Deep file\n')
      expect(deep.length).toBeGreaterThan(512)

      await expect(server.handle('listDirectory', [deep, true, false, root], INTERNAL_HANDLER_CTX))
        .resolves.toMatchObject({
          currentPath: deep,
          entries: [{ name: 'notes.txt', path, isDir: false }],
          error: null,
        })
      // SAFETY: The internal preview call uses only the session and checkout fields.
      const ctx = { session: { sessionId: 'deep-files', workingDirectory: root, projectPath: root } } as IpcContext
      await expect(server.handle('readProjectFile', [ctx, { path, cwd: deep }], INTERNAL_HANDLER_CTX))
        .resolves.toMatchObject({
          ok: true, kind: 'text', path, displayPath: 'notes.txt', contents: 'Deep file\n', size: 10,
        })
      await expect(server.handle('readProjectFile', [ctx, { path: relative(root, deep) }], INTERNAL_HANDLER_CTX))
        .resolves.toMatchObject({ ok: false, isDirectory: true })
    } finally {
      await rm(sandbox, { recursive: true, force: true })
    }
  })

  test('the shared server registers them, so a standalone host can open and save files', async () => {
    // WHY: these lived in the desktop-only handlers. A paired headless host
    // listed the tree but failed every click and every save.
    const { DatabaseSync } = await import('./helpers/bun-sqlite')
    mock.module('node:sqlite', () => ({ DatabaseSync }))
    const { registerFilesystemHandlers } = await import('@solus/server/transport/handlers/filesystem-handlers')
    const registered: string[] = []
    registerFilesystemHandlers({ register: (name: string) => registered.push(name) } as never)
    expect(registered).toEqual(expect.arrayContaining([
      'listProjectFiles', 'readProjectFile', 'writeFile', 'searchFiles', 'searchProjectContents',
    ]))
  })
})

describe('file search for an @ mention', () => {
  test('names a project file relative to the project, so the mention resolves in the session checkout', async () => {
    // WHY: on Windows the display path kept the main checkout's absolute path
    // (`C:\repo\README.md`), because the prefix to remove was `C:\repo/`. A
    // mention picked before a worktree existed then sent the agent's edit to
    // the main checkout, and the worktree's diff stayed empty.
    const { DatabaseSync } = await import('./helpers/bun-sqlite')
    mock.module('node:sqlite', () => ({ DatabaseSync }))
    const { mkdtempSync, realpathSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { registerFilesystemHandlers } = await import('@solus/server/transport/handlers/filesystem-handlers')
    const { INTERNAL_PRINCIPAL } = await import('@solus/server/admission/principal')
    const handlers = new Map<string, (args: unknown[], ctx: unknown) => Promise<{ files: { path: string; display: string }[] }>>()
    registerFilesystemHandlers({ register: (name: string, handler: never) => handlers.set(name, handler) } as never)
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'solus-search-display-')))
    try {
      writeFileSync(join(project, 'README.md'), 'hi')
      const result = await handlers.get('searchFiles')!(['README', [project]], { principal: INTERNAL_PRINCIPAL })
      const readme = result.files.find((file) => file.path === join(project, 'README.md'))
      expect(readme?.display).toBe('README.md')
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  })
  test('searches every folder of a codebase, and an equal match in the working directory comes first', async () => {
    // WHY: a session in a codebase works in several folders, but `@` searched
    // only the working directory, so a file in another member could not be
    // named. The working directory is still where most mentions point.
    const { DatabaseSync } = await import('./helpers/bun-sqlite')
    mock.module('node:sqlite', () => ({ DatabaseSync }))
    const { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { registerFilesystemHandlers } = await import('@solus/server/transport/handlers/filesystem-handlers')
    const { INTERNAL_PRINCIPAL } = await import('@solus/server/admission/principal')
    const handlers = new Map<string, (args: unknown[], ctx: unknown) => Promise<{ files: { path: string; display: string; label?: string }[] }>>()
    registerFilesystemHandlers({ register: (name: string, handler: never) => handlers.set(name, handler) } as never)
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'solus-search-codebase-')))
    const app = join(parent, 'app')
    const api = join(parent, 'api')
    try {
      mkdirSync(join(app, 'src'), { recursive: true })
      mkdirSync(api)
      // fff ranks a match one folder deeper a little lower: the boost lifts it back over the other folder's match.
      writeFileSync(join(app, 'src', 'settings.ts'), 'x')
      writeFileSync(join(api, 'settings.ts'), 'x')
      writeFileSync(join(api, 'server.ts'), 'x')
      const search = (query: string, roots: string[]) => handlers.get('searchFiles')!([query, roots], { principal: INTERNAL_PRINCIPAL })

      const fromApp = await search('settings', [app, api])
      expect(fromApp.files.map((file) => file.path)).toEqual([join(app, 'src', 'settings.ts'), join(api, 'settings.ts')])
      const fromApi = await search('settings', [api, app])
      expect(fromApi.files.map((file) => file.path)).toEqual([join(api, 'settings.ts'), join(app, 'src', 'settings.ts')])

      const [server] = (await search('server', [app, api])).files
      // The mention writes the absolute path, so it resolves from any checkout; the row shows the folder.
      expect(server).toMatchObject({ path: join(api, 'server.ts'), display: join(api, 'server.ts'), label: 'api/server.ts' })

      // A folder inside another folder is indexed once, by the outer one.
      const nested = await search('server', [parent, api])
      expect(nested.files.filter((file) => file.path === join(api, 'server.ts'))).toHaveLength(1)

      // A working directory inside a container root keeps its own relative paths.
      const [inContainer] = (await search('server', [api, parent])).files
      expect(inContainer).toMatchObject({ path: join(api, 'server.ts'), display: 'server.ts' })
      expect(inContainer?.label).toBeUndefined()
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})

describe('find in files over the folders of a session', () => {
  test('lists the working directory first, names the other folder of each match, and skips a folder that is gone', async () => {
    // WHY: a codebase session works in several folders, but Find in files read
    // only one. A match of another folder must name it, or it opens in the wrong pane.
    const { DatabaseSync } = await import('./helpers/bun-sqlite')
    mock.module('node:sqlite', () => ({ DatabaseSync }))
    const { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { registerFilesystemHandlers } = await import('@solus/server/transport/handlers/filesystem-handlers')
    const { INTERNAL_PRINCIPAL } = await import('@solus/server/admission/principal')
    type Result = { ok: true; matches: { path: string; root?: string; lineNumber: number }[] } | { ok: false; error: string }
    const handlers = new Map<string, (args: unknown[], ctx: unknown) => Promise<Result>>()
    registerFilesystemHandlers({ register: (name: string, handler: never) => handlers.set(name, handler) } as never)
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'solus-content-codebase-')))
    const app = join(parent, 'app')
    const api = join(parent, 'api')
    try {
      mkdirSync(join(api, 'src'), { recursive: true })
      mkdirSync(app)
      writeFileSync(join(app, 'login.ts'), 'export const token = 1\n')
      writeFileSync(join(api, 'src', 'login.ts'), 'const a = 0\nexport const token = 2\n')
      const result = await handlers.get('searchProjectContents')!([
        { session: { workingDirectory: app } },
        { query: 'export const token', roots: [app, api, join(parent, 'gone')], caseSensitive: false, wholeWord: false, useRegex: false },
      ], { principal: INTERNAL_PRINCIPAL })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.matches.map(({ path, root, lineNumber }) => ({ path, root, lineNumber }))).toEqual([
        { path: 'login.ts', root: undefined, lineNumber: 1 },
        { path: 'src/login.ts', root: api, lineNumber: 2 },
      ])
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })
})
