/** The client hints Chromium sends with a user agent (CDP's `UserAgentMetadata`). */
interface UserAgentMetadata {
  brands: { brand: string; version: string }[]
  fullVersionList: { brand: string; version: string }[]
  platform: string
  platformVersion: string
  architecture: string
  bitness: string
  model: string
  mobile: boolean
  wow64: boolean
}

export interface ChromeIdentity {
  userAgent: string
  userAgentMetadata: UserAgentMetadata
}

/** The platform name Chrome reports in `Sec-CH-UA-Platform`. */
function clientHintPlatform(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  if (platform === 'win32') return 'Windows'
  return 'Unknown'
}

/**
 * The headless shell as the Chrome it is built from: its user agent without
 * `HeadlessChrome`, and client hints whose brands, platform, and architecture
 * agree with that user agent. Changing the string alone is not enough — sites
 * compare it with `Sec-CH-UA` and block a page whose two answers disagree.
 * Null when the user agent names no HeadlessChrome version: there is nothing to
 * correct then.
 */
export function chromeIdentity(
  headlessUserAgent: string,
  host: { platform: NodeJS.Platform; arch: string; release: string },
): ChromeIdentity | null {
  const version = /HeadlessChrome\/((\d+)[\d.]*)/.exec(headlessUserAgent)
  const fullVersion = version?.[1]
  const major = version?.[2]
  if (!version || !fullVersion || !major) return null
  const brands = (versionOf: (version: string) => string): { brand: string; version: string }[] => [
    { brand: 'Chromium', version: versionOf(major) },
    { brand: 'Google Chrome', version: versionOf(major) },
    { brand: 'Not A(Brand', version: versionOf('99') },
  ]
  return {
    // Chrome reduces the version in its user agent to the major number.
    userAgent: headlessUserAgent.replace(version[0], `Chrome/${major}.0.0.0`),
    userAgentMetadata: {
      brands: brands((value) => value),
      fullVersionList: brands((value) => (value === major ? fullVersion : `${value}.0.0.0`)),
      platform: clientHintPlatform(host.platform),
      platformVersion: host.platform === 'linux' ? host.release : '',
      architecture: host.arch.startsWith('arm') ? 'arm' : 'x86',
      bitness: host.arch.endsWith('64') ? '64' : '32',
      model: '',
      mobile: false,
      wow64: false,
    },
  }
}
