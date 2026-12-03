import { afterEach, expect, spyOn, test } from 'bun:test'
import { fetchLatestRelease } from '@solus/server/updates/release-sources'

afterEach(() => { (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.() })

test('the host release source reads Solus without knowing about agent installations', async () => {
  const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ tag_name: 'v1.2.0', html_url: 'https://github.com/example/solus/releases/tag/v1.2.0' }))
  expect(await fetchLatestRelease('1.0.0')).toEqual({ version: '1.2.0', url: 'https://github.com/example/solus/releases/tag/v1.2.0' })
  expect(fetch.mock.calls[0]?.[1]?.headers).toEqual({ 'user-agent': 'solus-server/1.0.0' })
})

test('a blocked host release source reports the HTTP failure', async () => {
  spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 403 }))
  await expect(fetchLatestRelease('1.0.0')).rejects.toThrow('HTTP 403')
})

test('a server uses the newest stable release with its archive and checksums', async () => {
  const archive = 'solus-server-linux-arm64.tar.gz'
  const release = (version: string, assets: string[]) => ({
    tag_name: `v${version}`, html_url: `https://github.com/example/solus/releases/tag/v${version}`,
    assets: assets.map((name) => ({ name, state: 'uploaded' })),
  })
  const compatible = [archive, 'SHA256SUMS']
  const fetch = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(release('1.7.0', ['solus-server-linux-x64.tar.gz', 'SHA256SUMS'])))
    .mockResolvedValueOnce(Response.json([
      release('1.6.0', [archive]),
      { ...release('1.5.0', compatible), prerelease: true },
      release('1.4.0', compatible),
    ], { headers: { link: '<https://api.github.com/page2>; rel="next"' } }))
    .mockResolvedValueOnce(Response.json([release('1.4.1', compatible), release('1.3.0', compatible)]))

  expect(await fetchLatestRelease('1.0.0', archive)).toEqual({
    version: '1.4.1', url: 'https://github.com/example/solus/releases/tag/v1.4.1',
  })
  expect(fetch).toHaveBeenCalledTimes(3)
})
