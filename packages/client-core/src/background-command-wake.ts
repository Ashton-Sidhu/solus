



export interface BackgroundCommandWake {
  command: string
  exitCode: number | null
  output: string | null
  attention: boolean
}

const HEADER_LINE = /^A background command finished after your turn ended(?: \(exit (-?\d+)\))?: (.*)$/
const OUTPUT_HEAD = '\n\nOutput (last part):\n'

export function backgroundCommandWake(text: string): BackgroundCommandWake | null {
  const trimmed = text.trimStart()
  const lineEnd = trimmed.indexOf('\n')
  const header = HEADER_LINE.exec(lineEnd === -1 ? trimmed : trimmed.slice(0, lineEnd))
  if (!header) return null
  const exitCode = header[1] === undefined ? null : Number(header[1])
  const outputAt = trimmed.indexOf(OUTPUT_HEAD)
  const output = outputAt === -1 ? null : trimmed.slice(outputAt + OUTPUT_HEAD.length)
  return {
    command: header[2]!,
    exitCode,
    output: output && output.length > 0 ? output : null,
    attention: exitCode !== null && exitCode !== 0,
  }
}

export function backgroundCommandWakeSummary(wake: BackgroundCommandWake): string {
  return wake.exitCode === null ? 'finished' : `exit ${wake.exitCode}`
}
