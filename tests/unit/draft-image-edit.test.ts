import { afterAll, beforeAll, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { uuid } from '@solus/contracts/uuid'
import type { Attachment } from '@solus/contracts/types'
import { attachmentUploads } from '@solus/workspace-ui/components/input/lib/attachment-uploads.svelte'
import { saveDraftImageEdit } from '@solus/workspace-ui/components/input/lib/draft-image-edit.ts'

const { window } = new JSDOM()
const originalFileReader = globalThis.FileReader
beforeAll(() => { globalThis.FileReader = window.FileReader })
afterAll(() => {
  globalThis.FileReader = originalFileReader
  window.close()
})

function draft() {
  const attachment: Attachment = {
    id: uuid(),
    name: 'capture.jpg',
    path: '/host/capture.jpg',
    hostPath: '/host/capture.jpg',
    hostServerId: 'desktop',
    type: 'image',
    dataUrl: 'data:image/jpeg;base64,b2xk',
    mimeType: 'image/jpeg',
  }
  return {
    attachment,
    attachments: [attachment],
    serverId: 'desktop',
    render: async () => new window.Blob(['new'], { type: 'image/png' }),
    isCurrent: () => true,
  }
}

test('a send waits and receives the edited image under the same attachment ID', async () => {
  const options = draft()
  const { promise, resolve } = Promise.withResolvers<string>()
  const save = saveDraftImageEdit({
    ...options,
    upload: (name, dataUrl) => {
      expect(name).toBe('capture.png')
      expect(dataUrl).toBe('data:image/png;base64,bmV3')
      return promise
    },
  })

  expect(attachmentUploads.isUploading(options.attachments)).toBe(true)
  expect(options.attachments[0]).toBe(options.attachment)
  const landed = attachmentUploads.landed(options.attachment)
  resolve('/host/edited/capture.png')
  await save
  expect(options.attachments[0]).toMatchObject({
    id: options.attachment.id,
    hostPath: '/host/edited/capture.png',
    dataUrl: 'data:image/png;base64,bmV3',
    mimeType: 'image/png',
  })
  expect(await landed).toEqual({ status: 'landed', attachment: options.attachments[0] })
  expect(attachmentUploads.isUploading(options.attachments)).toBe(false)
})

test('an upload failure leaves the original ready and the edit can be retried', async () => {
  const options = draft()
  await expect(saveDraftImageEdit({
    ...options,
    upload: async () => { throw new Error('offline') },
  })).rejects.toThrow('offline')
  expect(options.attachments[0]).toBe(options.attachment)
  expect(attachmentUploads.stateFor(options.attachment.id)).toBeUndefined()

  await saveDraftImageEdit({ ...options, upload: async () => undefined })
  expect(options.attachments[0]).toMatchObject({ path: 'capture.png', dataUrl: 'data:image/png;base64,bmV3' })
  expect(options.attachments[0].hostPath).toBeUndefined()
})

test('a host change after upload keeps the old image and its path', async () => {
  const options = draft()
  let isCurrent = true
  await expect(saveDraftImageEdit({
    ...options,
    isCurrent: () => isCurrent,
    upload: async () => {
      isCurrent = false
      return '/old-host/capture.png'
    },
  })).rejects.toThrow('The draft changed')
  expect(options.attachments[0]).toBe(options.attachment)
  expect(attachmentUploads.isUploading(options.attachments)).toBe(false)
})
