import { z } from 'zod'

const size = { cols: z.int().min(2).max(2000), rows: z.int().min(1).max(1000) }
const id = z.uuid()

export const terminalRequest = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open'), id, cwd: z.string().min(1).max(32768), ...size }),
  z.object({ kind: z.literal('resize'), id, ...size }),
  z.object({ kind: z.literal('write'), id, data: z.string().max(65536) }),
  z.object({ kind: z.literal('read'), id }),
  z.object({ kind: z.literal('close'), id }),
])

export type TerminalRequest = z.infer<typeof terminalRequest>
export type TerminalOutput = { data: string; exitCode?: number }
