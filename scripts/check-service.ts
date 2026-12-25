import { once } from 'node:events'
import { mkdirSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { z } from 'zod'

const root = resolve(import.meta.dir, '..')
// Keep the socket path short even when the checkout is nested under a long worktree path.
const directory = join(relative(process.cwd(), root), '.solus-dev', 'checks')
const sources = ['check-service.ts', 'check-files.ts', 'vite-lucide-imports.ts']
  .map((file) => readFileSync(join(import.meta.dir, file), 'utf8'))
const version = Bun.hash([root, Bun.version, ...sources, statSync(join(root, 'bun.lock')).mtimeMs].join('\n')).toString(36)
const idleMs = 60_000
const windows = process.platform === 'win32'
const endpoint = windows ? `\\\\.\\pipe\\solus-check-${version}` : `${directory}/${version}.sock`
const pathSchema = z.string().refine((path) => !isAbsolute(path) && !path.split(/[\\/]/).includes('..'))
const request = z.object({ config: pathSchema, files: z.array(pathSchema) })
const response = z.union([
  z.object({ diagnostics: z.array(z.object({ file: z.string(), line: z.number(), message: z.string() })) }),
  z.object({ failure: z.string() }),
])

function serve() {
  if (!windows) mkdirSync(directory, { recursive: true, mode: 0o700 })
  let active = 0
  const server = createServer((socket) => {
    active++
    clearTimeout(idle)
    socket.setTimeout(idleMs, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      active--
      if (!active) idle = setTimeout(() => server.close(), idleMs)
    })
    let body = ''
    socket.setEncoding('utf8')
    async function receive(chunk: string) {
      body += chunk
      if (!body.endsWith('\n')) return
      socket.off('data', receive)
      socket.setTimeout(0)
      try {
        const { config, files } = request.parse(JSON.parse(body))
        // Only the winner of a simultaneous startup loads the compiler.
        const { checkFiles } = await import('./check-files')
        const diagnostics = checkFiles(config, files)
        socket.end(JSON.stringify({ diagnostics }))
        Bun.gc(false)
      } catch (error) {
        socket.end(JSON.stringify({ failure: String(error) }))
      }
    }
    socket.on('data', receive)
  })
  let idle = setTimeout(() => server.close(), idleMs)
  server.on('error', (error) => {
    clearTimeout(idle)
    if (!('code' in error && error.code === 'EADDRINUSE')) throw error
  })
  server.listen(endpoint)
}

async function openService() {
  for (let attempt = 0; attempt < 250; attempt++) {
    const before = windows ? undefined : statSync(endpoint, { throwIfNoEntry: false })
    const socket = connect(endpoint)
    try {
      await once(socket, 'connect')
      return socket
    } catch (error) {
      socket.destroy()
      if (!(error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ECONNREFUSED'))) throw error
      if (!attempt) {
        // Bun can report ENOENT for a socket left by a crashed worker on macOS.
        if (before?.isSocket() && statSync(endpoint, { throwIfNoEntry: false })?.ino === before.ino) {
          try { unlinkSync(endpoint) } catch (failure) {
            if (!(failure instanceof Error && 'code' in failure && failure.code === 'ENOENT')) throw failure
          }
        }
        const child = Bun.spawn([process.execPath, '--smol', import.meta.path], {
          cwd: root, detached: true, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',
        })
        child.unref()
      }
      await Bun.sleep(40)
    }
  }
  throw new Error('Could not start the checkout’s TypeScript checker')
}

export async function checkWithService(config: string, files: string[]) {
  const socket = await openService()
  socket.setEncoding('utf8')
  socket.write(JSON.stringify({ config, files }) + '\n')
  let body = ''
  for await (const chunk of socket) body += chunk
  if (!body) throw new Error('The TypeScript checker exited before returning diagnostics.')
  const result = response.parse(JSON.parse(body))
  if ('failure' in result) throw new Error(result.failure)
  return result.diagnostics
}

if (import.meta.main) serve()
