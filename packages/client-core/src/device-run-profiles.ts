import type { DeviceProjectInfo, DeviceRunProfile } from '@solus/contracts/device-types'


export interface RunProfilePreset {
  label: string
  profile: DeviceRunProfile
}

export const RUN_PROFILE_PRESETS: RunProfilePreset[] = [
  {
    label: 'iOS Simulator',
    profile: {
      name: 'iOS simulator',
      platform: 'ios',
      target: 'simulator',
      cwd: 'ios',
      command: ['xcodebuild', '-scheme', 'App', '-configuration', 'Debug', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', 'build', 'build'],
      artifact: 'build/Build/Products/Debug-iphonesimulator/*.app',
    },
  },
  {
    label: 'iPhone or iPad',
    profile: {
      name: 'iOS device',
      platform: 'ios',
      target: 'device',
      cwd: 'ios',
      command: ['xcodebuild', '-scheme', 'App', '-configuration', 'Debug', '-destination', 'generic/platform=iOS', '-derivedDataPath', 'build', '-allowProvisioningUpdates', '-allowProvisioningDeviceRegistration', 'build'],
      artifact: 'build/Build/Products/Debug-iphoneos/*.app',
    },
  },
  {
    label: 'Android',
    profile: {
      name: 'Android',
      platform: 'android',
      target: 'any',
      cwd: 'android',
      command: ['./gradlew', 'assembleDebug'],
      artifact: 'app/build/outputs/apk/debug/*.apk',
    },
  },
]

export type BuildConfiguration = 'Debug' | 'Release'

export function withConfiguration(draft: Pick<RunProfileDraft, 'commandText' | 'artifact'>, configuration: BuildConfiguration): Pick<RunProfileDraft, 'commandText' | 'artifact'> {
  const words = splitCommand(draft.commandText)
  if (words[0] === 'xcodebuild') {
    const at = words.indexOf('-configuration')
    if (at >= 0) words[at + 1] = configuration
    else words.splice(words.at(-1) === 'build' ? words.length - 1 : words.length, 0, '-configuration', configuration)
    return { commandText: joinCommand(words), artifact: draft.artifact.replace(/(^|\/)(Debug|Release)-(iphoneos|iphonesimulator)\//, `$1${configuration}-$3/`) }
  }
  return {
    commandText: joinCommand(words.map((word) => (/^assemble(Debug|Release)$/.test(word) ? `assemble${configuration}` : word))),
    artifact: draft.artifact.replace(/(^|\/)apk\/(debug|release)\//, `$1apk/${configuration.toLowerCase()}/`),
  }
}

export function presetFolder(profile: Pick<DeviceRunProfile, 'platform'>, info: DeviceProjectInfo | null | undefined): string {
  const native = profile.platform === 'ios' ? 'ios' : 'android'
  for (const marker of info?.markers ?? []) {
    if (profile.platform === 'ios' && /\.(xcworkspace|xcodeproj)$/.test(marker)) return marker.split('/').slice(0, -1).join('/') || '.'
    if (profile.platform === 'android' && (marker === 'android' || marker.endsWith('/android'))) return marker
  }
  const marker = info?.markers.find((candidate) => /(^|\/)(package\.json|pubspec\.yaml|capacitor\.config)$/.test(candidate))
  const app = marker ? marker.split('/').slice(0, -1).join('/') : ''
  return app ? `${app}/${native}` : native
}

export function projectPreset(profile: DeviceRunProfile, info: DeviceProjectInfo | null | undefined, folderEntries: readonly string[] = []): DeviceRunProfile {
  const cwd = presetFolder(profile, info)
  if (profile.platform !== 'ios') return { ...profile, cwd }
  const container = folderEntries.find((name) => name.endsWith('.xcworkspace')) ?? folderEntries.find((name) => name.endsWith('.xcodeproj'))
  if (!container) return { ...profile, cwd }
  const scheme = container.replace(/\.(xcworkspace|xcodeproj)$/, '')
  const flag = container.endsWith('.xcworkspace') ? '-workspace' : '-project'
  const rest = profile.command.slice(1).filter((word, index, words) => !['-scheme', '-project', '-workspace'].includes(word) && !['-scheme', '-project', '-workspace'].includes(words[index - 1] ?? ''))
  return { ...profile, cwd, command: ['xcodebuild', flag, container, '-scheme', scheme, ...rest] }
}

export function splitCommand(text: string): string[] {
  const words: string[] = []
  let word = ''
  let quote: '"' | "'" | null = null
  let inWord = false
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = null
      else word += char
    } else if (char === '"' || char === "'") {
      quote = char
      inWord = true
    } else if (/\s/.test(char)) {
      if (inWord) words.push(word)
      word = ''
      inWord = false
    } else {
      word += char
      inWord = true
    }
  }
  if (inWord) words.push(word)
  return words
}

export function joinCommand(command: readonly string[]): string {
  return command.map((word) => (word !== '' && /^[^\s"']+$/.test(word) ? word : word.includes("'") ? `"${word}"` : `'${word}'`)).join(' ')
}

export interface RunProfileDraft {
  name: string
  platform: DeviceRunProfile['platform']
  target: DeviceRunProfile['target']
  cwd: string
  commandText: string
  artifact: string
  appId: string
}

export function profileDraft(profile: DeviceRunProfile): RunProfileDraft {
  return { name: profile.name, platform: profile.platform, target: profile.target, cwd: profile.cwd, commandText: joinCommand(profile.command), artifact: profile.artifact, appId: profile.appId ?? '' }
}
