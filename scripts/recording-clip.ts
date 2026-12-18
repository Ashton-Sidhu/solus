import { execFileSync } from 'node:child_process'
import { linkSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, extname, join, parse, resolve } from 'node:path'

const timeline = 'setpts=PTS-STARTPTS,fps=30'

function createClip(source: string, destination: string): void {
  if (extname(destination).toLowerCase() !== '.mp4') throw new Error('Use an .mp4 output file.')
  const input = ['-nostdin', '-v', 'error', '-i', source, '-map', '0:v:0', '-an']
  const activity = execFileSync('ffmpeg', [
    ...input, '-vf', timeline + ',freezedetect=n=0.000001:d=1,metadata=print:file=-', '-f', 'null', '-',
  ], { encoding: 'utf8' })

  const cuts: string[] = []
  let start: number | undefined
  for (const line of activity.split(/\r?\n/)) {
    const match = /^lavfi\.freezedetect\.freeze_(start|end)=(.+)$/.exec(line)
    if (!match) continue
    const time = Number(match[2])
    if (!Number.isFinite(time)) throw new Error('FFmpeg returned an invalid frame time.')
    if (match[1] === 'start') start = time
    else if (start !== undefined) {
      cuts.push(`between(t,${start + 0.5},${time - 0.3})`)
      start = undefined
    }
  }
  if (start !== undefined) cuts.push(`gt(t,${start + 0.5})`)
  const filters = [timeline]
  if (cuts.length) filters.push(`select='not(${cuts.join('+')})'`, 'setpts=N')
  filters.push('pad=ceil(iw/2)*2:ceil(ih/2)*2')
  const directory = mkdtempSync(join(dirname(destination), '.solus-clip-'))
  const clip = join(directory, 'clip.mp4')
  try {
    execFileSync('ffmpeg', [...input, '-vf', filters.join(','), '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', clip], { stdio: 'inherit' })
    linkSync(clip, destination)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

const [source, output, ...extra] = process.argv.slice(2)
if (!source || extra.length) {
  console.error('Usage: bun run clip:recording <recording> [output.mp4]')
  process.exitCode = 1
} else {
  try {
    const destination = resolve(output ?? join(dirname(source), parse(source).name + '-clip.mp4'))
    createClip(resolve(source), destination)
    console.log(destination)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
