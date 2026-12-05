import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EDITOR_APPS } from '@solus/desktop-main/editor-apps'
import { TERMINAL_APPS } from '@solus/desktop-main/terminal-apps'
import { findAppBundle } from '@solus/desktop-main/mac-apps'

const OUTPUT_DIRECTORY = join(import.meta.dirname, '../packages/workspace-ui/src/components/settings/app-icons')
const ICON_PIXELS = 128

const SYSTEM_TERMINAL_BUNDLE = 'Terminal.app'

const FINDER_BUNDLE_PATH = '/System/Library/CoreServices/Finder.app'

const ICON_SOURCES = new Map<string, string>([
  ['zed', 'https://raw.githubusercontent.com/zed-industries/zed/main/crates/zed/resources/app-icon.png'],
  ['kitty', 'https://raw.githubusercontent.com/kovidgoyal/kitty/master/logo/kitty.icns'],
  ['alacritty', 'https://raw.githubusercontent.com/alacritty/alacritty/master/extra/osx/Alacritty.app/Contents/Resources/alacritty.icns'],
  ['wezterm', 'https://raw.githubusercontent.com/wez/wezterm/main/assets/macos/WezTerm.app/Contents/Resources/terminal.icns'],

  ['nvim', 'https://raw.githubusercontent.com/neovim/neovim/master/runtime/nvim.png'],
  ['helix', 'https://raw.githubusercontent.com/helix-editor/helix/master/contrib/helix.png'],
  ['emacs', 'https://raw.githubusercontent.com/emacs-mirror/emacs/master/etc/images/icons/hicolor/128x128/apps/emacs.png'],
])

interface IconTarget {
  id: string
  name: string
  bundle: string
  path?: string
}

const targets: IconTarget[] = [
  ...EDITOR_APPS.map((app) => ({ id: app.id, name: app.name, bundle: app.macAppBundle ?? '' })),
  ...TERMINAL_APPS.map((app) => ({
    id: app.id,
    name: app.name,
    bundle: app.macAppBundle ?? SYSTEM_TERMINAL_BUNDLE,
  })),
  { id: 'finder', name: 'Finder', bundle: '', path: FINDER_BUNDLE_PATH },
]

function bundleIconFile(appPath: string): string | null {
  try {
    const declared = execFileSync(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleIconFile', 'raw', join(appPath, 'Contents', 'Info.plist')],
      { encoding: 'utf8', timeout: 2000 },
    ).trim()
    if (!declared) return null
    const file = declared.endsWith('.icns') ? declared : `${declared}.icns`
    const path = join(appPath, 'Contents', 'Resources', file)
    return existsSync(path) ? path : null
  } catch {
    return null
  }
}

function writeIcon(sourcePath: string, id: string): void {
  execFileSync(
    '/usr/bin/sips',
    ['-s', 'format', 'png', '-Z', String(ICON_PIXELS), sourcePath, '--out', join(OUTPUT_DIRECTORY, `${id}.png`)],
    { timeout: 10000, stdio: 'ignore' },
  )
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47])

function isIconImage(bytes: Buffer): boolean {
  return bytes.subarray(0, 4).equals(PNG_MAGIC) || bytes.subarray(0, 4).toString('ascii') === 'icns'
}

async function downloadIcon(url: string, id: string): Promise<string> {
  let lastError = 'no attempt made'
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 4000))
    try {
      const response = await fetch(url)
      if (!response.ok) {
        lastError = `${response.status} ${response.statusText}`
        continue
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (!isIconImage(bytes)) {
        lastError = `not an image: ${bytes.subarray(0, 48).toString('utf8').trim()}`
        continue
      }
      const path = join(tmpdir(), `solus-icon-source-${id}${url.endsWith('.png') ? '.png' : '.icns'}`)
      writeFileSync(path, bytes)
      return path
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(lastError)
}

if (process.platform !== 'darwin') {
  console.error('App icons can only be extracted from macOS bundles.')
  process.exit(1)
}

mkdirSync(OUTPUT_DIRECTORY, { recursive: true })

const written: string[] = []
const skipped: string[] = []

for (const target of targets) {
  const appPath = target.path ?? (target.bundle ? findAppBundle(target.bundle) : null)
  const localIcns = appPath ? bundleIconFile(appPath) : null
  if (localIcns) {
    try {
      writeIcon(localIcns, target.id)
      written.push(`${target.id}.png — ${target.name} (installed bundle)`)
    } catch (err) {
      skipped.push(`${target.name} — ${err instanceof Error ? err.message : String(err)}`)
    }
    continue
  }

  const sourceUrl = ICON_SOURCES.get(target.id)
  if (!sourceUrl) {
    skipped.push(`${target.name} — not installed, no recorded source`)
    continue
  }
  try {
    writeIcon(await downloadIcon(sourceUrl, target.id), target.id)
    written.push(`${target.id}.png — ${target.name} (${new URL(sourceUrl).pathname.split('/').slice(1, 3).join('/')})`)
  } catch (err) {
    skipped.push(`${target.name} — download failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

console.log(`Wrote ${written.length} icon(s) to ${OUTPUT_DIRECTORY}`)
for (const line of written) console.log(`  + ${line}`)
if (skipped.length > 0) {
  console.log(`\nSkipped ${skipped.length}, which keep their brand mark:`)
  for (const line of skipped) console.log(`  - ${line}`)
}
console.log(`\nCommitted icons: ${readdirSync(OUTPUT_DIRECTORY).join(', ')}`)
