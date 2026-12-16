const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses')
const { packageLayout } = require('./desktop-package-layout.cjs')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ARCH_NAMES = ['ia32', 'x64', 'armv7l', 'arm64', 'universal']

const PROBE_TIMEOUT_MS = 30_000
const VOICE_PROBE_TIMEOUT_MS = 120_000
const MAX_MAC_ARM64_APP_BYTES = 600_000_000

const RUNTIME_PROBE_SOURCE = `
const { pathToFileURL } = await import('node:url')
const { sep, dirname, join } = await import('node:path')
const { readdirSync } = await import('node:fs')
const fff = await import(pathToFileURL(process.argv[1]).href)
const binaryPath = fff.findBinary()
if (!binaryPath) throw new Error('findBinary() resolved nothing inside the packaged app')
if (binaryPath.includes('.asar' + sep) && !binaryPath.includes('.asar.unpacked'))
  throw new Error('findBinary() resolved into the asar archive instead of its unpacked sibling: ' + binaryPath)
const created = fff.FileFinder.create({
  basePath: process.argv[2],
  disableWatch: true,
  disableMmapCache: true,
  disableContentIndexing: true,
})
if (!created.ok) throw new Error('FileFinder.create failed: ' + String(created.error))
created.value.destroy()
console.log('fff-probe-ok ' + binaryPath)

const sdk = await import(pathToFileURL(process.argv[3]).href)
if (typeof sdk.query !== 'function') throw new Error('Packaged Claude SDK could not load')
const anthropicPackages = readdirSync(join(dirname(process.argv[3]), '..'))
if (anthropicPackages.some(name => name.startsWith('claude-agent-sdk-')))
  throw new Error('Bundled Claude executable packages must not ship; setup installs Claude on the host')
console.log('claude-sdk-probe-ok')
`

function probePackagedRuntime(context) {
  const archName = ARCH_NAMES[context.arch]
  if (context.electronPlatformName !== process.platform || archName !== process.arch) {
    console.log(`[afterPack] runtime probe skipped: cannot run ${context.electronPlatformName}/${archName} on this host`)
    return
  }

  const { resourcesDir, executable } = packageLayout(context)
  const unpackedNatives = path.join(
    resourcesDir,
    'app.asar.unpacked',
    'node_modules',
    '@ff-labs',
    `fff-bin-${context.electronPlatformName}-${archName}${context.electronPlatformName === "linux" ? "-gnu" : ""}`
  )
  if (!fs.existsSync(unpackedNatives)) {
    throw new Error(`[afterPack] fff native library was not unpacked; expected ${unpackedNatives}. Check the asarUnpack globs in package.json.`)
  }

  const fffEntry = path.join(resourcesDir, 'app.asar', 'node_modules', '@ff-labs', 'fff-node', 'dist', 'index.js')
  const claudeEntry = path.join(resourcesDir, 'app.asar', 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'sdk.mjs')
  const voiceBinary = path.join(resourcesDir, 'transcription', process.platform === 'win32' ? 'solus-transcription.exe' : 'solus-transcription')
  const voiceEnv = process.env.SOLUS_VOICE_CACHE_HIT === 'true' ? { ...process.env, GGML_METAL_DEVICES: '0' } : process.env
  const voiceVersion = execFileSync(voiceBinary, ['--probe'], { encoding: 'utf8', env: voiceEnv, timeout: VOICE_PROBE_TIMEOUT_MS })
  if (!voiceVersion.startsWith('solus-transcription/2 transcribe.cpp/'))
    throw new Error('[afterPack] Packaged voice runtime failed its protocol check')
  if (process.platform !== 'win32') {
    const probe = name => execFileSync(path.join(resourcesDir, 'agentic-vault', name), ['--version'], { encoding: 'utf8', timeout: PROBE_TIMEOUT_MS }).trim()
    if (probe('av') !== 'agentic-vault/2 agent/1' || !probe('av-iroh').endsWith(' agentic-vault/sync/2'))
      throw new Error('[afterPack] Packaged Agentic Vault failed its protocol check')
  }
  const monitorBinary = path.join(resourcesDir, 'resource-monitor', process.platform === 'win32' ? 'solus-resource-monitor.exe' : 'solus-resource-monitor')
  if (process.env.CI || fs.existsSync(monitorBinary)) {
    const hello = JSON.parse(execFileSync(monitorBinary, [], { input: '', encoding: 'utf8', timeout: PROBE_TIMEOUT_MS }).split('\n')[0])
    if (hello.type !== 'hello' || hello.version !== 3)
      throw new Error('[afterPack] Packaged resource monitor failed its protocol check')
  }
  const probeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solus-runtime-probe-'))

  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_PATH: '', SOLUS_DATA_DIR: probeRoot }
  delete env.ELECTRON_NO_ASAR
  delete env.NODE_OPTIONS

  try {
    const output = execFileSync(
      executable,
      ['--no-global-search-paths', '--input-type=module', '--eval', RUNTIME_PROBE_SOURCE, fffEntry, probeRoot, claudeEntry],
      { env, timeout: PROBE_TIMEOUT_MS, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    )
    console.log(`[afterPack] ${output.trim()}`)
  } catch (err) {
    const detail = [err.stdout, err.stderr].filter(Boolean).join('\n').trim()
    throw new Error(`[afterPack] packaged runtime validation failed. Check the native file filters, asarUnpack, and fff-node patch.\n${detail || err.message}`)
  } finally {
    fs.rmSync(probeRoot, { recursive: true, force: true })
  }
}

function directoryBytes(directory) {
  let bytes = 0
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) bytes += directoryBytes(entryPath)
    else if (entry.isFile()) bytes += fs.statSync(entryPath).size
  }
  return bytes
}

module.exports = async function afterPack(context) {
  const { appPath, fusePath } = packageLayout(context)
  const bytes = directoryBytes(appPath)
  console.log(`[afterPack] app size: ${(bytes / 1_000_000).toFixed(1)} MB`)
  if (context.electronPlatformName === 'darwin' && ARCH_NAMES[context.arch] === 'arm64' && bytes > MAX_MAC_ARM64_APP_BYTES) {
    throw new Error('[afterPack] Mac ARM64 app exceeds 600 MB. Check for bundled CLIs, duplicate renderer packages, or non-target native libraries.')
  }
  probePackagedRuntime(context)
  await flipFuses(fusePath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: context.electronPlatformName === 'win32',
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: context.electronPlatformName !== 'linux',
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  })
}
