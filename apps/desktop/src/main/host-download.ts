import { basename } from 'path'
import type { DownloadItem, Event as ElectronEvent, WebContents } from 'electron'
import type { HostDownloadResult } from '@solus/contracts/host-api'

/** Chromium creates the download item even when the host refuses or cannot be reached, so every download settles through it. */
export function downloadFromHost(contents: WebContents, url: string, name: string): Promise<HostDownloadResult> {
  return new Promise((resolve) => {
    const onWillDownload = (_event: ElectronEvent, item: DownloadItem, source: WebContents): void => {
      if (source !== contents || item.getURLChain()[0] !== url) return
      contents.session.off('will-download', onWillDownload)
      if (name && !item.getContentDisposition()) item.setSaveDialogOptions({ defaultPath: basename(name) })
      item.on('updated', (_updated, state) => {
        if (state !== 'interrupted') return
        resolve('failed')
        item.cancel()
      })
      item.once('done', (_done, state) => {
        resolve(state === 'completed' ? 'saved' : state === 'cancelled' ? 'cancelled' : 'failed')
      })
    }
    contents.session.on('will-download', onWillDownload)
    contents.downloadURL(url)
  })
}
