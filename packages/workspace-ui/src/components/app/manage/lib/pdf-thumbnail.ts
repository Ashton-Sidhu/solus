/// <reference types="vite/client" />
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'


const THUMBNAIL_WIDTH = 480

export async function pdfFirstPage(bytes: ArrayBuffer): Promise<Blob> {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes) })
  try {
    const document = await loadingTask.promise
    const page = await document.getPage(1)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: THUMBNAIL_WIDTH / base.width })
    const canvas = window.document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    await page.render({ canvas, viewport }).promise
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The page was not drawn.'))), 'image/png'))
  } finally {
    void loadingTask.destroy()
  }
}
