import { describe, expect, mock, spyOn, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AssetCreateUrlRequest, AssetCreateUrlResult } from '@solus/contracts/rpc'
import type { IpcContext } from '@solus/contracts/types'
import { createAssetUrl, serveAssetToken } from '@solus/server/data/assets/assets'
import { downloadHostVideo } from '@solus/workspace-ui/components/ui/video-player/video-download'

const host = 'https://files.example'
const relativeUrl = '/api/assets/file.signature'
const downloadUrl = `${host}${relativeUrl}`
const assetId = `${'a'.repeat(64)}.mp4`
const request = { serverId: 'files', assetId }
const mint = mock((_ctx: IpcContext | undefined, _request: AssetCreateUrlRequest) =>
  Promise.resolve<AssetCreateUrlResult>({ relativeUrl, expiresAt: 1000, isVideoDownload: true }))
const mintOnLocalHost = mock(async () => { throw new Error('The video is not on the local host.') })
const downloadHostAsset = mock(async (_url: string) => true)
const downloadBlob = mock((_name: string, _blob: Blob) => {})
let connection = {}

mock.module('@solus/client-core/server-connections', () => ({
  serverConnections: {
    httpOriginFor: (serverId: string) => serverId === 'files' ? host : 'http://127.0.0.1:3000',
    connectionFor: () => connection,
    apiFor: (serverId: string) => ({ assetCreateUrl: serverId === 'files' ? mint : mintOnLocalHost }),
  },
}))
mock.module('@solus/client-core/host-catalog', () => ({ activeOrganizationId: () => 'org' }))
mock.module('@solus/client-core/local-api', () => ({ localApi: { downloadHostAsset } }))
mock.module('@solus/workspace-ui/components/work/lib/work-export', () => ({ downloadBlob }))

describe('video download', () => {
  test('asks the selected host for a named attachment and passes the URL to Electron', async () => {
    const fetchFile = spyOn(globalThis, 'fetch')
    try {
      await downloadHostVideo(request, 'demo.mp4')
      expect(mint).toHaveBeenLastCalledWith(undefined, { assetId, name: 'demo.mp4', videoDownload: true })
      expect(downloadHostAsset).toHaveBeenLastCalledWith(downloadUrl)
      expect(fetchFile).not.toHaveBeenCalled()
    } finally {
      fetchFile.mockRestore()
    }
  })

  test('downloads an agent file from its remote host to the desktop', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'solus-video-download-'))
    const path = join(directory, 'remote-demo.mp4')
    const bytes = new Uint8Array([1, 2, 3, 4])
    const secret = Buffer.alloc(32, 9)
    try {
      await writeFile(path, bytes)
      mint.mockImplementationOnce((ctx, input) => createAssetUrl(ctx, input, { secret }))
      downloadHostAsset.mockImplementationOnce(async (url) => {
        const remoteUrl = new URL(url)
        expect(remoteUrl.origin).toBe(host)
        const response = await serveAssetToken(remoteUrl.pathname.slice('/api/assets/'.length), { method: 'GET' }, { secret })
        expect(response.status).toBe(200)
        expect(response.headers.get('Content-Disposition')).toContain('attachment; filename="remote-demo.mp4"')
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
        return true
      })
      await downloadHostVideo({ serverId: 'files', path })
      expect(mint).toHaveBeenLastCalledWith(undefined, { path, name: undefined, videoDownload: true })
      expect(mintOnLocalHost).not.toHaveBeenCalled()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('does not start a download after the host connection changes', async () => {
    downloadHostAsset.mockClear()
    const pending = Promise.withResolvers<AssetCreateUrlResult>()
    mint.mockImplementationOnce(() => pending.promise)
    const download = downloadHostVideo(request)
    connection = {}
    pending.resolve({ relativeUrl, expiresAt: 1000, isVideoDownload: true })
    await expect(download).rejects.toThrow('changed connection')
    expect(downloadHostAsset).not.toHaveBeenCalled()
  })

  test('can still download a video from a host that only serves inline media', async () => {
    mint.mockImplementationOnce(async () => ({ relativeUrl, expiresAt: 1000 }))
    const fetchFile = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('video'))
    try {
      await downloadHostVideo(request, 'legacy.mp4')
      expect(downloadBlob).toHaveBeenCalledTimes(1)
      const [name, blob] = downloadBlob.mock.calls[0]
      expect(name).toBe('legacy.mp4')
      expect(await blob.text()).toBe('video')
    } finally {
      fetchFile.mockRestore()
    }
  })
})
