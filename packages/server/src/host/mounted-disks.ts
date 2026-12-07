import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import type { HostMountedDisks } from '@solus/contracts/host-resources'

const MAX_DISKS = 64
const MAX_OUTPUT = 128 * 1024
const CACHE_MS = 60_000

export function parseMountedDisks(platform: NodeJS.Platform, output: string, complete: boolean): HostMountedDisks {
  const disks: HostMountedDisks['disks'] = []
  const seen = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    if (!line || line.startsWith('Filesystem')) continue
    if (line.length > 4096) { complete = false; continue }
    let mount: string
    let key: string
    let totalBytes: number
    let availableBytes: number
    if (platform === 'win32') {
      const fields = line.split('\t')
      if (fields.length !== 3 || !/^[A-Z]:\\$/i.test(fields[0]!) ||
        !/^\d+$/.test(fields[1]!) || !/^\d+$/.test(fields[2]!)) {
        complete = false
        continue
      }
      mount = fields[0]!
      key = mount.toUpperCase()
      totalBytes = Number(fields[1])
      availableBytes = Number(fields[2])
    } else {
      const row = /^(.+?)\s+(\d+)\s+\d+\s+(-?\d+)\s+\d+%\s+(\/.*)$/.exec(line)
      if (!row) { complete = false; continue }
      mount = row[4]!
      let source = row[1]!
      if (platform === 'darwin') {
        const device = /^(\/dev\/\S+)\s+(\S+)$/.exec(source)
        if (!device || (mount !== '/' && !mount.startsWith('/Volumes/'))) continue
        source = device[2] === 'apfs' ? device[1]!.replace(/s\d+(s\d+)?$/, '') : device[1]!
      } else {
        const device = /^(.+)\s+(\S+)$/.exec(source)
        if (!device) { complete = false; continue }
        source = device[1]!.trimEnd()
        const type = device[2]
        if (type === 'zfs') source = source.split('/')[0]!
        else if (!(source.startsWith('/dev/') || (type === 'overlay' && mount === '/'))) continue
        if (/^\/dev\/(loop|ram)\d/.test(source) || /^\/boot(?:\/|$)/.test(mount)) continue
      }
      key = source
      totalBytes = Number(row[2]) * 1024
      availableBytes = Number(row[3]) * 1024
    }
    if (seen.has(key)) continue
    if (disks.length >= MAX_DISKS || !Number.isSafeInteger(totalBytes) || totalBytes <= 0 ||
      !Number.isSafeInteger(availableBytes) || mount.length > 1024) { complete = false; continue }
    seen.add(key)
    disks.push({ mount, totalBytes, availableBytes: Math.max(0, Math.min(availableBytes, totalBytes)) })
  }
  return { disks, complete }
}

let active = false

function discover(): Promise<HostMountedDisks> {
  const platform = process.platform
  if (active || !['darwin', 'linux', 'win32'].includes(platform)) return Promise.resolve({ disks: [], complete: false })
  const windows = platform === 'win32'
  const exe = windows ? win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/df'
  const args = windows
    ? ['-NoProfile', '-NonInteractive', '-Command', [
        '$failed = $false',
        'foreach ($drive in [IO.DriveInfo]::GetDrives()) {',
        '  if ($drive.DriveType -ne "Fixed") { continue }',
        '  try { "{0}`t{1}`t{2}" -f $drive.Name,$drive.TotalSize,$drive.AvailableFreeSpace }',
        '  catch { $failed = $true }',
        '}',
        'if ($failed) { exit 1 }',
      ].join('\n')]
    : [platform === 'darwin' ? '-lkPY' : '-lkPT']
  return new Promise((resolve) => {
    let partial = ''
    active = true
    const child = execFile(exe, args, { maxBuffer: MAX_OUTPUT, killSignal: 'SIGKILL', windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }, (error, stdout) => {
      active = false
      clearTimeout(timer)
      const end = stdout.lastIndexOf('\n')
      resolve(parseMountedDisks(platform, error ? stdout.slice(0, end + 1) : stdout, !error))
    })
    child.stdout?.on('data', (chunk: string) => {
      if (partial.length < MAX_OUTPUT) partial += chunk.slice(0, MAX_OUTPUT - partial.length)
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve(parseMountedDisks(platform, partial.slice(0, partial.lastIndexOf('\n') + 1), false))
    }, 2000)
  })
}

let cached: { at: number; value: Promise<HostMountedDisks> } | undefined

export function readMountedDisks(): Promise<HostMountedDisks> {
  if (!cached || performance.now() - cached.at >= CACHE_MS) cached = { at: performance.now(), value: discover() }
  return cached.value
}
