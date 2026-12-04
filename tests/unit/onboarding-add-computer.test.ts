import { describe, expect, test } from 'bun:test'
import { desktopDownloadUrl } from '@solus/contracts/remote-machines'
import { desktopInstallTimeline } from '@solus/workspace-ui/components/onboarding/lib/add-computer'
import { defaultInstallShell, serverInstallCommand } from '@solus/workspace-ui/components/onboarding/lib/server-install-command'

// Add a computer and the desktop link page (docs/plans/one-page-onboarding.md decisions 11 and 12, §3.4).


describe('the desktop app timeline', () => {
  const statuses = (input: Parameters<typeof desktopInstallTimeline>[0]) => desktopInstallTimeline(input).map((entry) => entry.status)

  test('in pair mode there are three steps, and pairing is not stuck dimmed after download', () => {
    expect(statuses(false)).toEqual(['open', 'next', 'next'])
    expect(statuses(true)).toEqual(['done', 'open', 'open'])
  })

  test('the download is the site’s build for each system', () => {
    expect(desktopDownloadUrl('macos')).toBe('https://solus.sh/api/download')
    expect(desktopDownloadUrl('windows')).toBe('https://solus.sh/api/download?platform=windows')
  })
})

describe('the server command', () => {

  test('a browser on Windows opens on the PowerShell tab, and each tab has its own command', () => {
    // WHY: the Unix command fails in PowerShell, which left a Windows person with a code that never linked.
    expect(defaultInstallShell('windows')).toBe('windows')
    expect(defaultInstallShell('macos')).toBe('unix')
  })

  test('with no account, the command only installs and starts Solus; the person pairs after', () => {
    expect(serverInstallCommand('unix')).toEndWith('| sh -s -- --setup')
    expect(serverInstallCommand('windows')).toEndWith('-Setup')
  })
})
