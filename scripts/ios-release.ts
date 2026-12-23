import { $ } from 'bun'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const root = resolve(import.meta.dir, '..')
const bundleId = 'sh.solus.mobile'
const targets = [
  { name: 'Solus', id: bundleId },
  { name: 'ExpoWidgetsTarget', id: bundleId + '.widgets' },
  { name: 'expo-sharing-extension', id: bundleId + '.sharing' },
]
const hook = readFileSync(join(import.meta.dir, 'ios-release.rb'), 'utf8')
const start = performance.now()
const elapsed = () => ((performance.now() - start) / 1000).toFixed(1) + 's'

async function cachePath() {
  const setting = await $`defaults read com.apple.dt.Xcode IDECustomDerivedDataLocation`.quiet().nothrow()
  const base = process.env.SOLUS_IOS_CACHE_ROOT || setting.text().trim() || join(homedir(), 'Library/Developer/Xcode/DerivedData')
  if (!base.startsWith('/') || (base.startsWith('/Volumes/') && !existsSync(base.split('/').slice(0, 3).join('/')))) {
    throw new Error(`Check that the Xcode build volume is mounted: ${base}`)
  }
  return join(base, 'SolusLocalRelease')
}

const paths = ['apps/mobile', 'packages', 'package.json', 'bun.lock', 'tsconfig.json']

async function snapshot(cache: string, revision: string) {
  const source = join(cache, 'source')
  const stamp = join(cache, 'revision')
  const previous = existsSync(stamp) && existsSync(source) ? readFileSync(stamp, 'utf8').trim() : ''
  if (previous === revision) return
  rmSync(stamp, { force: true })

  // A patch keeps unchanged files (especially Swift sources) and their timestamps.
  // Recreate the snapshot if the old commit disappeared or generated files diverged.
  if (previous) {
    const patch = await $`git diff --no-ext-diff --no-textconv --binary ${previous} ${revision} -- ${paths}`.quiet().nothrow()
    if (!patch.exitCode) {
      const applied = patch.stdout.length === 0 ||
        (await $`git apply --no-index --whitespace=nowarn - < ${patch.stdout}`.cwd(source).quiet().nothrow()).exitCode === 0
      if (applied) {
        writeFileSync(stamp, revision)
        return
      }
    }
  }

  const staging = join(cache, 'snapshot')
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging)
  const archive = join(cache, 'snapshot.tar')
  await $`git archive -o ${archive} ${revision} ${paths}`
  await $`tar -xf ${archive} -C ${staging}`
  await $`rsync -rlpc --delete --exclude=node_modules --exclude=/apps/mobile/ios --exclude=/apps/mobile/.generated ${staging}/ ${source}/`
  rmSync(archive)
  rmSync(staging, { recursive: true })
  writeFileSync(stamp, revision)
}

// Xcode tracks edits to existing native sources. CocoaPods needs the file list
// again when one appears or disappears, or when a config or dependency changes.
export function nativeInputs(tree: string) {
  return tree.replace(/^100644 blob [a-f0-9]+\t(?=apps\/mobile\/(modules|native)\/.*\.(swift|m|mm|c|cpp)$)/gm, '')
}

async function prepare(cache: string, revision: string, refresh: boolean) {
  const source = join(cache, 'source')
  const mobile = join(source, 'apps/mobile')
  const ios = join(mobile, 'ios')
  const stamp = join(cache, 'native-inputs')
  const inputs = [
    'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', '.pnpmfile.cjs', 'patches', 'deps',
    'app.config.ts', 'plugins', 'assets', 'modules', 'native', 'generated-uniwind-default-theme-variables.json',
    'scripts/lib/public-config.ts', 'react-native.config.js',
  ].map(path => 'apps/mobile/' + path)
  const tree = await $`git ls-tree -r ${revision} bun.lock ${inputs}`.text()
  const key = nativeInputs(tree) + hook + (process.env.T3CODE_MOBILE_VERSION ?? '')
  if (!refresh && existsSync(join(ios, 'Solus.xcworkspace')) && existsSync(stamp) && readFileSync(stamp, 'utf8') === key) return

  console.log('Preparing native dependencies and the production workspace (slow on first run)…')
  rmSync(stamp, { force: true })
  const diff = await $`git diff --quiet ${revision} -- bun.lock apps/mobile/pnpm-lock.yaml apps/mobile/package.json apps/mobile/patches apps/mobile/deps`.nothrow()
  if (diff.exitCode) throw new Error('Commit dependency changes and install the locked dependencies first.')
  await $`rsync -a --delete --exclude=.cache --exclude=electron/dist node_modules/ ${source}/node_modules/`
  await $`rsync -a --delete apps/mobile/node_modules/ ${mobile}/node_modules/`
  await $`node node_modules/expo/bin/cli prebuild --platform ios --clean --no-install`.cwd(mobile)
  appendFileSync(join(ios, 'Podfile'), '\n' + hook)
  await $`pod install`.cwd(ios)
  writeFileSync(stamp, key)
}

const device = z.object({
  hardwareProperties: z.object({ deviceType: z.string(), udid: z.string() }),
  connectionProperties: z.object({ pairingState: z.string() }),
})
const deviceList = z.object({ result: z.object({ devices: z.array(device) }) })
const installedApp = z.object({ bundleIdentifier: z.string(), bundleVersion: z.string() })
const installedApps = z.object({ result: z.object({ apps: z.array(installedApp) }) })

async function installed(device: string) {
  const data = await $`xcrun devicectl device info apps --device ${device} --bundle-id ${bundleId} --timeout 10 --json-output -`.quiet().json()
  const app = installedApps.parse(data).result.apps.find(a => a.bundleIdentifier === bundleId)
  return app ? z.coerce.number().int().positive().parse(app.bundleVersion) : 0
}

async function devices(requested: string[]) {
  if (requested.length) return Promise.all(requested.map(async id => ({ id, version: await installed(id) })))
  const data = await $`xcrun devicectl list devices --json-output -`.quiet().json()
  const paired = deviceList.parse(data).result.devices.filter(d =>
    d.connectionProperties.pairingState === 'paired' && ['iPhone', 'iPad'].includes(d.hardwareProperties.deviceType))
  const found = await Promise.all(paired.map(async d => {
    const id = d.hardwareProperties.udid
    return { id, version: await installed(id) }
  }))
  return found.filter(d => d.version > 0)
}

async function release(cache: string) {
  const { values } = parseArgs({ options: {
    'build-only': { type: 'boolean' }, refresh: { type: 'boolean' },
    device: { type: 'string', multiple: true }, number: { type: 'string' },
  } })
  const revision = (await $`git rev-parse HEAD`.text()).trim()
  console.log(`Production iOS · ${revision.slice(0, 10)} · ${cache}`)
  const [destinations] = await Promise.all([
    values['build-only'] ? [] : devices(values.device ?? []),
    snapshot(cache, revision),
  ])
  if (!values['build-only'] && !destinations.length) throw new Error('No paired iPhone or iPad with Solus. Use --device <id> for a first install.')
  const counter = join(cache, 'build-number')
  const previous = existsSync(counter) ? Number(readFileSync(counter, 'utf8')) : 0
  const last = Math.max(previous, ...destinations.map(d => d.version))
  const number = z.coerce.number().int().positive().parse(values.number ?? last + 1)
  if (number <= last) throw new Error(`Choose a build number above ${last}.`)
  await prepare(cache, revision, Boolean(values.refresh))
  const ios = join(cache, 'source/apps/mobile/ios')
  for (const { name } of targets) {
    await $`plutil -replace CFBundleVersion -string ${number} ${ios}/${name}/Info.plist`
  }
  console.log(`[${elapsed()}] Building Release ${number}…`)
  const log = join(cache, 'build.log')
  const derived = join(cache, 'DerivedData')
  const team = process.env.DEVELOPMENT_TEAM || 'F4AQ9YJ7Q3'
  const args = [
    '-workspace', 'Solus.xcworkspace', '-scheme', 'Solus', '-configuration', 'Release',
    '-destination', 'generic/platform=iOS', '-derivedDataPath', derived, '-jobs', '6',
    'COMPILER_INDEX_STORE_ENABLE=NO', 'DEBUG_INFORMATION_FORMAT=dwarf', `DEVELOPMENT_TEAM=${team}`,
    // The widget generates its final Info.plist from Xcode build settings.
    `CURRENT_PROJECT_VERSION=${number}`,
  ]
  const result = await $`xcodebuild ${args} -showBuildTimingSummary build &> ${log}`.cwd(ios).nothrow()
  if (result.exitCode) throw new Error(`Xcode failed. See ${log}`)
  const app = join(derived, 'Build/Products/Release-iphoneos/Solus.app')
  await $`codesign --verify --deep --strict ${app}`
  for (const { name, id } of targets) {
    const product = id === bundleId ? app : join(app, 'PlugIns', name + '.appex')
    const plist = z.object({ CFBundleIdentifier: z.literal(id), CFBundleVersion: z.literal(String(number)) })
    plist.parse(await $`plutil -convert json -o - ${product}/Info.plist`.json())
  }
  if (!existsSync(join(app, 'main.jsbundle'))) throw new Error('Missing production JavaScript bundle')
  writeFileSync(counter, String(number))
  console.log(`[${elapsed()}] Signed ${app}`)
  const results = await Promise.allSettled(destinations.map(async ({ id }) => {
    await $`xcrun devicectl device install app --device ${id} ${app}`
    if (await installed(id) !== number) throw new Error(`Build ${number} not found on ${id}`)
    console.log(`[${elapsed()}] Verified build ${number} on ${id}`)
  }))
  const errors = results.filter(result => result.status === 'rejected')
  if (errors.length) throw new AggregateError(errors.map(error => error.reason), 'Some devices failed to update')
}

if (import.meta.main) {
  process.chdir(root)
  const cache = await cachePath()
  const tmp = join(cache, 'tmp')
  mkdirSync(tmp, { recursive: true, mode: 0o700 })
  if (process.env.SOLUS_IOS_LOCKED !== cache) {
    const child = Bun.spawn(['lockf', '-t', '0', join(cache, 'lock'), process.execPath, import.meta.path, ...process.argv.slice(2)], {
      stdio: ['inherit', 'inherit', 'inherit'],
      env: { ...process.env, SOLUS_IOS_LOCKED: cache, TMPDIR: tmp, CI: '1', NODE_ENV: 'production', APP_VARIANT: 'production', EXPO_NO_GIT_STATUS: '1', COCOAPODS_DISABLE_STATS: 'true' },
    })
    process.exit(await child.exited)
  }
  await release(cache)
}
