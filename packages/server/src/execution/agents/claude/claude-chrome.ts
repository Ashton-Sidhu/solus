import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'

interface ChromeHost {
  platform: NodeJS.Platform
  home: string
  env: NodeJS.ProcessEnv
}

function browserRoots({ platform, home, env }: ChromeHost): string[] {
  if (platform === 'darwin') {
    return [
      'Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium', 'Microsoft Edge',
      'BraveSoftware/Brave-Browser', 'Arc/User Data', 'Vivaldi', 'com.operasoftware.Opera',
    ].map(folder => join(home, 'Library', 'Application Support', folder))
  }
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    const roaming = env.APPDATA || join(home, 'AppData', 'Roaming')
    const roots = [
      'Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome SxS', 'Chromium',
      'Microsoft/Edge', 'BraveSoftware/Brave-Browser', 'Vivaldi',
    ].map(folder => join(local, folder, 'User Data'))
    return [...roots, join(roaming, 'Opera Software', 'Opera Stable')]
  }
  if (platform === 'linux') {
    const config = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, '.config')
    return [
      'google-chrome', 'google-chrome-beta', 'google-chrome-unstable', 'chromium',
      'microsoft-edge', 'BraveSoftware/Brave-Browser', 'vivaldi', 'opera',
    ].map(folder => join(config, folder))
  }
  return []
}

async function hasExtension(root: string): Promise<boolean> {
  const names = await readdir(root).catch(() => null)
  if (!names) return false
  const profiles = ['', ...names.filter(name => /^(Default|Profile \d+)$/.test(name))]
  for (const profile of profiles) {
    const extension = join(root, profile, 'Extensions', 'fcoeoabgfenejglbffodgkkbkcdhcgfn')
    if ((await stat(extension).catch(() => null))?.isDirectory()) return true
  }
  return false
}

const chromePreference = z.object({ claudeInChromeDefaultEnabled: z.boolean().optional() })

export async function shouldEnableClaudeChrome(
  cwd: string,
  env: NodeJS.ProcessEnv,
  launchArgs: readonly string[],
  host: ChromeHost = {
    platform: process.platform,
    home: homedir(),
    env: {
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      APPDATA: process.env.APPDATA,
      XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    },
  },
): Promise<boolean> {
  if (launchArgs.some(arg => /^--(no-)?chrome(=|$)/.test(arg))) return false
  const keys = host.platform === 'win32' ? Object.keys(env).sort() : undefined
  const value = (name: string) => env[keys?.find(key => key.toUpperCase() === name) ?? name]
  if (value('CLAUDE_CODE_ENABLE_CFC') !== undefined) return false
  if (!(await Promise.all(browserRoots(host).map(hasExtension))).some(Boolean)) return false

  const configDir = value('CLAUDE_CONFIG_DIR')?.trim()
  const account = join(configDir ? resolve(cwd, configDir) : host.home, '.claude.json')
  try {
    return chromePreference.parse(JSON.parse(await readFile(account, 'utf8'))).claudeInChromeDefaultEnabled !== false
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT'
  }
}
