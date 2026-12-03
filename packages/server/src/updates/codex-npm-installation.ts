import { readFileSync, realpathSync, statSync } from 'node:fs'
import { win32 } from 'node:path'
import { z } from 'zod'
import { shimTarget } from '../cli-env'
import { softwareVersionSchema } from './software-adapter'

export interface CodexNpmInstallationFiles {
  realFile(path: string): string | null
  read(path: string): string | null
}

const diskFiles: CodexNpmInstallationFiles = {
  realFile(path) {
    try { return statSync(path).isFile() ? realpathSync(path) : null } catch { return null }
  },
  read(path) {
    try { return readFileSync(path, 'utf8') } catch { return null }
  },
}

const packageManifest = z.object({
  name: z.literal('@openai/codex'),
  version: softwareVersionSchema,
  bin: z.object({ codex: z.literal('bin/codex.js') }),
  optionalDependencies: z.record(z.string(), z.string()).optional(),
})
const platformManifest = z.object({ name: z.literal('@openai/codex'), version: z.string() })

function samePath(first: string | null, second: string): boolean {
  return first !== null && win32.normalize(first).toLowerCase() === win32.normalize(second).toLowerCase()
}

/** A Windows global npm prefix has the launcher shim beside node_modules. */
export function windowsCodexNpmPrefix(realPath: string, files: CodexNpmInstallationFiles = diskFiles): string | undefined {
  const binary = win32.normalize(realPath)
  const root = win32.parse(binary).root
  if (!win32.isAbsolute(binary) || root === '\\') return
  const layout = /^(.*)\\node_modules\\@openai\\codex\\(node_modules\\@openai\\codex-win32-(x64|arm64))\\vendor\\(x86_64|aarch64)-pc-windows-msvc\\bin\\codex\.exe$/i.exec(binary)
  if (!layout || !samePath(files.realFile(binary), binary)) return
  const [, prefixPath, platformPath, platformArch, targetArch] = layout
  const prefix = prefixPath.length < root.length ? root : prefixPath
  if (prefix.split('\\').some((part) => part.toLowerCase() === 'node_modules')) return
  const modules = win32.join(prefix, 'node_modules')
  if (files.realFile(win32.join(modules, '.bin', 'codex.cmd'))) return

  const packageRoot = win32.join(modules, '@openai', 'codex')
  const shim = win32.join(prefix, 'codex.cmd')
  const manifest = win32.join(packageRoot, 'package.json')
  const launcher = win32.join(packageRoot, 'bin', 'codex.js')
  if (![shim, manifest, launcher].every((file) => samePath(files.realFile(file), file))) return
  const shimText = files.read(shim)
  if (!shimText || !samePath(shimTarget(shimText, prefix), launcher)) return

  const arch = targetArch.toLowerCase() === 'x86_64' ? 'x64' : 'arm64'
  if (platformArch.toLowerCase() !== arch) return
  const platformFile = win32.join(packageRoot, platformPath, 'package.json')
  if (matchesPublishedPackage(files, manifest, platformFile, arch)) return prefix
}

function matchesPublishedPackage(files: CodexNpmInstallationFiles, manifest: string, platformFile: string, arch: 'x64' | 'arm64'): boolean {
  try {
    const parent = packageManifest.parse(JSON.parse(files.read(manifest) ?? 'null'))
    const dependency = parent.optionalDependencies?.[`@openai/codex-win32-${arch}`]
    const version = `${parent.version}-win32-${arch}`
    if (dependency !== `npm:@openai/codex@${version}` || !samePath(files.realFile(platformFile), platformFile)) return false
    return platformManifest.parse(JSON.parse(files.read(platformFile) ?? 'null')).version === version
  } catch { return false }
}
