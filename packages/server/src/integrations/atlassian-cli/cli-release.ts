import { z } from 'zod'
import {
  atlassianCliReleaseSchema, BUNDLED_ATLASSIAN_CLI_RELEASE, cliVersionSchema, compareCliVersions, type AtlassianCliRelease,
} from '@solus/contracts/atlassian-cli-release'
import { createLogger } from '../../logger'

const log = createLogger('integrations', 'atlassian-cli/cli-release.ts')


export const ATLASSIAN_CLI_RELEASE_URL = 'https://raw.githubusercontent.com/Ashton-Sidhu/solus/main/packages/contracts/src/atlassian-cli-release.json'
const ATLASSIAN_MANIFEST_URL = 'https://teamwork-graph.atlassian.com/cli/manifest.json'

const FETCH_TIMEOUT_MS = 15_000
const FRESH_MS = 24 * 60 * 60 * 1000
const RETRY_MS = 60 * 60 * 1000

const manifestSchema = z.object({
  version: cliVersionSchema,
  updatePolicy: z.object({ mode: z.string(), minimumVersion: cliVersionSchema.optional() }).optional(),
})
type AtlassianManifest = z.infer<typeof manifestSchema>

export interface CliTarget {
  version: string
  tested: boolean
}

export interface CliReleasesDeps {
  fetch: typeof fetch
  solusVersion: string
  bundled?: AtlassianCliRelease
  now?: () => number
}

function testedVersion(bundled: AtlassianCliRelease, published: AtlassianCliRelease | null, solusVersion: string): string {
  if (!published || compareCliVersions(solusVersion, published.minimumSolus) < 0) return bundled.version
  return compareCliVersions(published.version, bundled.version) > 0 ? published.version : bundled.version
}

export function cliTarget(tested: string, manifest: AtlassianManifest | null): CliTarget {
  const minimum = manifest?.updatePolicy && manifest.updatePolicy.mode !== 'none' ? manifest.updatePolicy.minimumVersion : undefined
  if (!manifest || !minimum || compareCliVersions(tested, minimum) >= 0) return { version: tested, tested: true }
  return { version: compareCliVersions(manifest.version, minimum) >= 0 ? manifest.version : minimum, tested: false }
}

export class CliReleases {
  private readonly bundled: AtlassianCliRelease
  private readonly now: () => number
  private cached: { target: CliTarget; until: number } | null = null
  private reading: Promise<CliTarget> | null = null

  constructor(private readonly deps: CliReleasesDeps) {
    this.bundled = deps.bundled ?? BUNDLED_ATLASSIAN_CLI_RELEASE
    this.now = deps.now ?? Date.now
  }

  target(force = false): Promise<CliTarget> {
    if (!force && this.cached && this.now() < this.cached.until) return Promise.resolve(this.cached.target)
    this.reading ??= this.read().finally(() => { this.reading = null })
    return this.reading
  }

  private async read(): Promise<CliTarget> {
    const [published, manifest] = await Promise.all([
      this.json(ATLASSIAN_CLI_RELEASE_URL, atlassianCliReleaseSchema),
      this.json(ATLASSIAN_MANIFEST_URL, manifestSchema),
    ])
    const target = cliTarget(testedVersion(this.bundled, published, this.deps.solusVersion), manifest)
    const answered = published !== null || manifest !== null
    this.cached = { target, until: this.now() + (answered ? FRESH_MS : RETRY_MS) }
    if (!target.tested) log.warn('atlassian_cli_untested_version', { version: target.version, minimum: manifest?.updatePolicy?.minimumVersion })
    return target
  }

  private async json<Document>(url: string, schema: z.ZodType<Document>): Promise<Document | null> {
    try {
      const response = await this.deps.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return null
      }
      const parsed = schema.safeParse(await response.json())
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }
}
