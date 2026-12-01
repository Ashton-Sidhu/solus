import { describe, expect, mock, spyOn, test } from 'bun:test'
import type { AssetCreateUrlRequest, AssetCreateUrlResult } from '@solus/contracts/rpc'
import type { IpcContext } from '@solus/contracts/types'
import { downloadHostVideo } from '@solus/workspace-ui/components/ui/video-player/video-download'

const host = 'https://files.example'
const relativeUrl = '/api/assets/file.signature'
const downloadUrl = `${host}${relativeUrl}`
const assetId = `${'a'.repeat(64)}.mp4`
const request = { serverId: 'files', assetId }
const mint = mock((_ctx: IpcContext | undefined, _request: AssetCreateUrlRequest) =>
  Promise.resolve<AssetCreateUrlResult>({ relativeUrl, expiresAt: 1000, isVideoDownload: true }))
const downloadHostAsset = mock(async (_url: string) => true)
const downloadBlob = mock((_name: string, _blob: Blob) => {})
let connection = {}

mock.module('@solus/client-core/server-connections', () => ({
  serverConnections: {
    httpOriginFor: () => host,
    connectionFor: () => connection,
    apiFor: () => ({ assetCreateUrl: mint }),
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
