import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, symlink, truncate, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { browserCaptureChatRef, stageBrowserCapture } from '@solus/server/browser/capture-attachment'
import { uploadFolderName } from '@solus/server/data/assets/attachment-store'
import { MAX_VIDEO_UPLOAD_BYTES } from '@solus/contracts/media-types'

async function fixture(run: (options: { secret: Buffer; assetsDir: string; attachmentsDir: string }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'solus-capture-attachment-'))
  try {
    const assetsDir = join(root, 'assets')
    await mkdir(assetsDir)
    await run({ secret: Buffer.alloc(32, 1), assetsDir, attachmentsDir: join(root, 'uploads') })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('stages the exact capture bytes in the originating chat folder', () => fixture(async (options) => {
  for (const extension of ['png', 'mp4']) {
    const bytes = Buffer.from(`captured ${extension} bytes`)
    const assetId = `${createHash('sha256').update(bytes).digest('hex')}.${extension}`
    await writeFile(join(options.assetsDir, assetId), bytes)
    const chat = browserCaptureChatRef('chat-a', assetId, options.secret)!
    const staged = await stageBrowserCapture('chat-a', assetId, chat.token, options)
    expect(dirname(staged.hostPath)).toBe(join(options.attachmentsDir, uploadFolderName('chat-a')))
    expect(staged.size).toBe(bytes.length)
    expect(staged.mimeType).toBe(extension === 'mp4' ? 'video/mp4' : 'image/png')
    expect(await readFile(staged.hostPath)).toEqual(bytes)
  }
}))

test('rejects wrong chats, hosts and asset ids, and refuses replaced or oversized files', () => fixture(async (options) => {
  const bytes = Buffer.from('capture')
  const assetId = `${createHash('sha256').update(bytes).digest('hex')}.mp4`
  const path = join(options.assetsDir, assetId)
  const chat = browserCaptureChatRef('chat-a', assetId, options.secret)!
  await expect(stageBrowserCapture('chat-b', assetId, chat.token, options)).rejects.toThrow(/does not belong/)
  await expect(stageBrowserCapture('chat-a', assetId, chat.token, { ...options, secret: Buffer.alloc(32, 2) })).rejects.toThrow(/does not belong/)
  await expect(stageBrowserCapture('chat-a', 'unrelated.png', chat.token, options)).rejects.toThrow(/does not belong/)
  await expect(stageBrowserCapture('chat-a', assetId, chat.token, options)).rejects.toThrow(/no longer available/)
  await writeFile(path, 'changed')
  await expect(stageBrowserCapture('chat-a', assetId, chat.token, options)).rejects.toThrow(/has changed/)
  await truncate(path, MAX_VIDEO_UPLOAD_BYTES + 1)
  await expect(stageBrowserCapture('chat-a', assetId, chat.token, options)).rejects.toThrow(/50 MiB/)
  await unlink(path)
  const other = join(options.assetsDir, 'other')
  await writeFile(other, bytes)
  await symlink(other, path)
  await expect(stageBrowserCapture('chat-a', assetId, chat.token, options)).rejects.toThrow(/no longer available/)
}))
