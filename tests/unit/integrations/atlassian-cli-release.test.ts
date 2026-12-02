import { describe, expect, test } from 'bun:test'
import { atlassianCliVersionText } from '@solus/contracts/atlassian-cli'
import { atlassianCliReleaseSchema, BUNDLED_ATLASSIAN_CLI_RELEASE, compareCliVersions } from '@solus/contracts/atlassian-cli-release'
import { ATLASSIAN_CLI_RELEASE_URL, CliReleases, cliTarget } from '@solus/server/integrations/atlassian-cli/cli-release'

/**
 * Which version of the Atlassian CLI a host must have
 * (docs/plans/atlassian-cli-server.md §16). What matters: a host moves only to
 * a version Solus was tested with, unless Atlassian refuses that version, and a
 * check that fails changes nothing.
 */

const BUNDLED = { version: '1.4.8', minimumSolus: '0.43.0' }

interface Documents {
  published?: { version: string; minimumSolus: string } | 'unreachable' | 'malformed'
  manifest?: { version: string; updatePolicy?: { mode: string; minimumVersion?: string } } | 'unreachable'
}

function releases(documents: Documents, solusVersion = '0.43.1') {
  const asked: string[] = []
  let now = Date.parse('2026-12-01T00:00:00.000Z')
  const fakeFetch: typeof fetch = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input)
    asked.push(url)
    const document = url === ATLASSIAN_CLI_RELEASE_URL ? documents.published : documents.manifest
    if (document === undefined || document === 'unreachable') throw new TypeError('fetch failed')
    if (document === 'malformed') return Response.json({ version: '../../outside', minimumSolus: '0.1.0' })
    return Response.json(document)
  }, { preconnect: fetch.preconnect })
  return {
    releases: new CliReleases({ fetch: fakeFetch, solusVersion, bundled: BUNDLED, now: () => now }),
    asked,
    later: (milliseconds: number) => { now += milliseconds },
  }
}

const HOUR = 60 * 60 * 1000

describe('the published release', () => {
  test('the file this build ships with is a valid release', () => {
    expect(atlassianCliReleaseSchema.safeParse(BUNDLED_ATLASSIAN_CLI_RELEASE).success).toBe(true)
  })

  test('versions compare by their numbers, not as text', () => {
    expect(compareCliVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareCliVersions('1.4.8', '1.4.8')).toBe(0)
    expect(compareCliVersions('1.4', '1.4.1')).toBeLessThan(0)
  })
})

describe('the version in the row of a connected server', () => {
  test('an update that is on its way or that failed is said, and the version in use stays the first fact', () => {
    // WHY: the connection works during an update and after a failed one. The row must not read as broken.
    expect(atlassianCliVersionText({ state: 'done', version: '1.4.8' }, 'MacBook Pro')).toBe('1.4.8 on MacBook Pro')
    expect(atlassianCliVersionText({ state: 'done', version: '1.4.8', update: { state: 'downloading', version: '1.5.0', receivedBytes: 1, totalBytes: 2 } }, 'MacBook Pro')).toBe('1.4.8 on MacBook Pro. Updating to 1.5.0.')
    expect(atlassianCliVersionText({ state: 'done', version: '1.4.8', update: { state: 'failed', version: '1.5.0', message: 'x' } }, 'MacBook Pro')).toBe('1.4.8 on MacBook Pro. The update to 1.5.0 failed. Solus tries again later.')
    expect(atlassianCliVersionText({ state: 'waiting' }, 'MacBook Pro')).toBe('')
  })
})

describe('the version a host must have', () => {
  test('a newer published version reaches a host with no new build', async () => {
    const { releases: reader } = releases({ published: { version: '1.5.0', minimumSolus: '0.43.0' } })
    expect(await reader.target()).toEqual({ version: '1.5.0', tested: true })
  })

  test('a published version that needs a newer Solus is not for this host', async () => {
    // WHY: the sign-in reads the CLI's screen text. An older Solus was not tested with the newer CLI's screen.
    const { releases: reader } = releases({ published: { version: '1.5.0', minimumSolus: '0.44.0' } })
    expect(await reader.target()).toEqual({ version: '1.4.8', tested: true })
  })

  test('a published version that is older than the build\'s own is not used', async () => {
    const { releases: reader } = releases({ published: { version: '1.4.7', minimumSolus: '0.40.0' } })
    expect(await reader.target()).toEqual({ version: '1.4.8', tested: true })
  })

  test('a published file that is not a version is ignored', async () => {
    // WHY: the version becomes part of a download address and of a folder name on the host.
    const { releases: reader } = releases({ published: 'malformed' })
    expect(await reader.target()).toEqual({ version: '1.4.8', tested: true })
  })

  test('when Atlassian refuses the tested version, the host takes Atlassian\'s current one and says it is not tested', async () => {
    // WHY: a CLI below Atlassian's minimum refuses each command. An untested CLI that runs is better than a tested one that does not.
    const manifest = { version: '1.6.2', updatePolicy: { mode: 'warn', minimumVersion: '1.6.0' } }
    expect(cliTarget('1.4.8', manifest)).toEqual({ version: '1.6.2', tested: false })
    expect(cliTarget('1.6.0', manifest)).toEqual({ version: '1.6.0', tested: true })
    // A policy that is off sets no minimum.
    expect(cliTarget('1.4.8', { version: '1.6.2', updatePolicy: { mode: 'none', minimumVersion: '1.6.0' } })).toEqual({ version: '1.4.8', tested: true })
    expect(cliTarget('1.4.8', null)).toEqual({ version: '1.4.8', tested: true })
  })

  test('a host asks once each day, and at once when a call says the CLI is too old', async () => {
    const { releases: reader, asked, later } = releases({ published: BUNDLED, manifest: { version: '1.4.8' } })
    await reader.target()
    await reader.target()
    expect(asked).toHaveLength(2)
    later(23 * HOUR)
    await reader.target()
    expect(asked).toHaveLength(2)
    await reader.target(true)
    expect(asked).toHaveLength(4)
    later(25 * HOUR)
    await reader.target()
    expect(asked).toHaveLength(6)
  })

  test('with no answer from either place the build\'s own version stays, and the host asks again in an hour', async () => {
    const { releases: reader, asked, later } = releases({ published: 'unreachable', manifest: 'unreachable' })
    expect(await reader.target()).toEqual({ version: '1.4.8', tested: true })
    later(2 * HOUR)
    await reader.target()
    expect(asked).toHaveLength(4)
  })
})
