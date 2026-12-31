import { isAbsolute } from 'node:path'
import type { IPty } from '@lydell/node-pty'
import { terminalRequest, type TerminalOutput } from '@solus/contracts/terminal'
import { launchProcess } from '../../cli-env'
import { resolveHomePath } from '../../platform/paths'
import type { SolusServer } from '../server'

class Terminal {
  private output = ''
  private exitCode?: number
  private waiting?: () => void
  private readonly lease = setTimeout(() => this.close(), 90_000).unref()

  constructor(readonly clientId: string, readonly cwd: string, readonly pty: IPty, private readonly remove: () => void) {
    pty.onData((data) => {
      this.output += data
      if (this.output.length >= 65536) pty.pause()
      this.waiting?.()
    })
    pty.onExit(({ exitCode }) => {
      this.exitCode = exitCode
      this.waiting?.()
    })
  }

  async read(): Promise<TerminalOutput> {
    if (this.waiting) throw new Error('A terminal read is already in progress')
    this.lease.refresh()
    if (!this.output && this.exitCode === undefined) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => this.waiting?.(), 20_000)
        this.waiting = () => {
          clearTimeout(timer)
          this.waiting = undefined
          resolve()
        }
      })
    }
    const data = this.output
    this.output = ''
    if (this.exitCode !== undefined) this.close()
    else if (data.length >= 65536) this.pty.resume()
    return { data, exitCode: this.exitCode }
  }

  close(): void {
    clearTimeout(this.lease)
    this.remove()
    this.waiting?.()
    if (this.exitCode === undefined) {
      this.exitCode = -1
      this.pty.kill()
    }
  }
}

export function registerTerminalHandler(server: SolusServer) {
  const terminals = new Map<string, Terminal>()
  server.register('terminal', async ([input], { clientId, abortSignal }) => {
    const request = terminalRequest.parse(input)
    const { id } = request
    if (request.kind === 'open') {
      const cwd = resolveHomePath(request.cwd)
      if (!isAbsolute(cwd)) throw new Error('The terminal needs an absolute working directory')
      const { spawn } = await import('@lydell/node-pty')
      abortSignal?.throwIfAborted()
      if (terminals.has(id) || terminals.size >= 64) throw new Error('Cannot open another terminal')
      const shell = process.platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/sh'
      const command = launchProcess(shell, [], { TERM: 'xterm-256color', COLORTERM: 'truecolor', PWD: cwd })
      const pty = spawn(command.file, command.args, {
        cwd, cols: request.cols, rows: request.rows, name: 'xterm-256color',
        env: command.env,
      })
      const terminal = new Terminal(clientId, cwd, pty, () => {
        if (terminals.get(id) === terminal) terminals.delete(id)
      })
      terminals.set(id, terminal)
      return null
    }
    const terminal = terminals.get(id)
    if (!terminal || terminal.clientId !== clientId) throw new Error('Terminal disconnected')
    switch (request.kind) {
      case 'close': terminal.close(); break
      case 'resize': terminal.pty.resize(request.cols, request.rows); break
      case 'write': terminal.pty.write(request.data); break
      case 'read': return terminal.read()
    }
    return null
  })
  return {
    folders: () => [...terminals.values()].map((terminal) => terminal.cwd),
    disconnect(clientId: string) {
      for (const terminal of terminals.values()) if (terminal.clientId === clientId) terminal.close()
    },
    dispose() {
      for (const terminal of terminals.values()) terminal.close()
    },
  }
}
