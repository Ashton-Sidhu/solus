import { readlinkSync, symlinkSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export function linkDirectory(target: string, link: string, platform: NodeJS.Platform = process.platform): void {
  symlinkSync(target, link, platform === 'win32' ? 'junction' : 'dir')
}

export function linksTo(link: string, target: string, platform: NodeJS.Platform = process.platform): boolean {
  const current = resolve(dirname(link), readlinkSync(link).replace(/^\\\\\?\\/, ''))
  const expected = resolve(target)
  return platform === 'win32' ? current.toLowerCase() === expected.toLowerCase() : current === expected
}
