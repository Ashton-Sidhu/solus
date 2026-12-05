
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, utimesSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '..')
const electronApp = join(root, 'node_modules/electron/dist/Electron.app')
const iconSource = join(root, 'resources/icon.icns')

if (process.platform === 'darwin' && !process.env.CI && existsSync(iconSource) && existsSync(electronApp)) {
  copyFileSync(iconSource, join(electronApp, 'Contents/Resources/electron.icns'))
  const now = new Date()
  utimesSync(electronApp, now, now)
  spawnSync('codesign', ['--force', '--deep', '--sign', '-', electronApp], { stdio: 'ignore' })
}
