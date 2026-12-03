import { z } from 'zod'
import { compareVersions, normalizeVersion } from '@solus/contracts/version'

const releaseSchema = z.object({
  tag_name: z.string().regex(/^v?\d+\.\d+\.\d+$/),
  html_url: z.url().startsWith('https://'),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  assets: z.array(z.object({ name: z.string(), state: z.string().optional() })).optional(),
})
export interface LatestRelease { version: string; url: string }

/** Solus releases only. Each AgentSoftware owns its agent's release source. */
export async function fetchLatestRelease(currentVersion: string, archive?: string): Promise<LatestRelease> {
  const repo = process.env.SOLUS_RELEASE_REPO || 'Ashton-Sidhu/solus'
  const apiBase = process.env.SOLUS_RELEASE_API_BASE || 'https://api.github.com'
  const releasesUrl = `${apiBase}/repos/${repo}/releases`
  const signal = AbortSignal.timeout(10_000)
  const request = async (url: string): Promise<Response> => {
    const response = await fetch(url, {
      signal, headers: { 'user-agent': `solus-server/${currentVersion}` },
    })
    if (!response.ok) throw new Error(`Update source returned HTTP ${response.status}.`)
    return response
  }
  const latest = releaseSchema.parse(await (await request(`${releasesUrl}/latest`)).json())
  if (!archive || hasServerAssets(latest, archive)) return releaseOf(latest)

  // Desktop and server packages publish separately. The newest desktop release
  // can appear before there is a complete server package for this host.
  let compatible: LatestRelease | null = null
  for (let page = 1; ; page++) {
    const response = await request(`${releasesUrl}?per_page=30&page=${page}`)
    for (const entry of z.array(z.unknown()).parse(await response.json())) {
      const release = releaseSchema.safeParse(entry)
      if (!release.success || !hasServerAssets(release.data, archive)) continue
      const candidate = releaseOf(release.data)
      if (!compatible || compareVersions(candidate.version, compatible.version) > 0) compatible = candidate
    }
    if (!response.headers.get('link')?.includes('rel="next"')) break
  }
  if (!compatible) throw new Error('No compatible Solus server release was found.')
  return compatible
}

function hasServerAssets(release: z.infer<typeof releaseSchema>, archive: string): boolean {
  if (release.draft || release.prerelease) return false
  const names = release.assets?.filter((asset) => asset.state === undefined || asset.state === 'uploaded').map((asset) => asset.name)
  return !!names?.includes(archive) && names.includes('SHA256SUMS')
}

function releaseOf(release: z.infer<typeof releaseSchema>): LatestRelease {
  return { version: normalizeVersion(release.tag_name), url: release.html_url }
}
