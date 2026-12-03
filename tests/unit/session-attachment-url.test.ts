import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ShareResource } from '@solus/contracts/sharing'
import { assertRpcAccess, RpcAccessError } from '@solus/server/admission/access-policy'
import type { Principal } from '@solus/server/admission/principal'
import { uploadFolderName } from '@solus/server/data/assets/attachment-store'
import { createSessionAttachmentUrl, serveAssetToken } from '@solus/server/data/assets/assets'

// A guest of a shared session reads its transcript, and the files people attached
// to it are part of that transcript. `assetCreateUrl` signs any media file on the
// host, so it stays the host's ordinary use; `sessionAttachmentUrl` signs only a
// file in the upload folder of the session the call names.

const secret = Buffer.alloc(32, 7)
const now = 1_000
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])

describe('sessionAttachmentUrl signs only the session\'s own uploads', () => {
  let sandbox = ''
  let attachmentsDir = ''
  let folder = ''

  beforeEach(async () => {
    sandbox = await mkdtemp(join(tmpdir(), 'solus-session-attachment-'))
    attachmentsDir = join(sandbox, 'attachments')
    folder = join(attachmentsDir, uploadFolderName('s1'))
    await mkdir(folder, { recursive: true })
  })
  afterEach(async () => {
    if (sandbox) await rm(sandbox, { recursive: true, force: true })
  })

  const sign = (sessionId: string, path: string, extra: { download?: boolean; name?: string } = {}) =>
    createSessionAttachmentUrl(sessionId, { path, ...extra }, { secret, now, attachmentsDir })
  const serve = (relativeUrl: string) => serveAssetToken(relativeUrl.replace('/api/assets/', ''), { method: 'GET' }, { secret, now })

  test('an image and a file uploaded to the session are served; the file downloads under its name', async () => {
    const image = join(folder, 'abc-shot.png')
    await writeFile(image, PNG)
    const shown = await serve((await sign('s1', image)).relativeUrl)
    expect(shown.status).toBe(200)
    expect(shown.headers.get('content-type')).toBe('image/png')

    const notes = join(folder, 'def-notes.txt')
    await writeFile(notes, 'hello')
    const saved = await serve((await sign('s1', notes, { download: true, name: 'notes.txt' })).relativeUrl)
    expect(saved.status).toBe(200)
    expect(saved.headers.get('content-disposition')).toContain('attachment; filename="notes.txt"')
    expect(await saved.text()).toBe('hello')
  })

  test('a file of another session, a host file, a `..` path, and a symlink out of the folder are refused', async () => {
    // WHY: a guest of s1 must not read a file attached to another session, or any host file.
    const other = join(attachmentsDir, uploadFolderName('s2'))
    await mkdir(other, { recursive: true })
    await writeFile(join(other, 'x.png'), PNG)
    const hostFile = join(sandbox, 'secret.png')
    await writeFile(hostFile, PNG)
    await symlink(hostFile, join(folder, 'link.png'))

    await expect(sign('s1', join(other, 'x.png'))).rejects.toThrow(/not attached to this session/)
    await expect(sign('s1', hostFile)).rejects.toThrow(/not attached to this session/)
    await expect(sign('s1', join(folder, '..', '..', 'secret.png'))).rejects.toThrow(/not attached to this session/)
    await expect(sign('s1', join(folder, 'link.png'))).rejects.toThrow(/not attached to this session/)
    await expect(sign('s1', 'abc-shot.png')).rejects.toThrow(/not attached to this session/)
    await expect(sign('s1', folder)).rejects.toThrow(/not attached to this session/)
  })

  test('the URL names the file that was signed: a file put in its place is not served', async () => {
    const image = join(folder, 'abc-shot.png')
    await writeFile(image, PNG)
    const { relativeUrl } = await sign('s1', image)
    await rm(image)
    await writeFile(image, PNG)
    expect((await serve(relativeUrl)).status).toBe(404)
  })
})

describe('the gate of sessionAttachmentUrl', () => {
  const guestOf = (sessionId: string): Principal => ({
    kind: 'guest', guestId: 'g1', displayName: 'Maya', deviceId: 'g1', expiresAt: 0, deviceLabel: 'Guest link',
    share: { resource: { kind: 'session', id: sessionId }, role: 'viewer', sharedByUserId: 'alice', linkSecretHash: 'h' },
  })
  /** The share table: a guest stands only on the one session its link names, with only `read.transcript`. */
  const linkTable = {
    standingFor: async (principal: Principal, resource: ShareResource) =>
      principal.kind === 'guest' && principal.share.resource.kind === resource.kind && principal.share.resource.id === resource.id
        ? { role: 'custom' as const, actions: ['read.transcript' as const] }
        : { role: 'none' as const },
  }
  const ctx = (sessionId: string) => ({ session: { sessionId }, window: {}, statusBar: {} })

  test('a guest who reads the shared session may ask; a guest of another session may not; assetCreateUrl stays refused', async () => {
    await expect(assertRpcAccess('sessionAttachmentUrl', guestOf('s1'), [ctx('s1'), { path: '/x' }], linkTable)).resolves.toBeUndefined()
    await expect(assertRpcAccess('sessionAttachmentUrl', guestOf('s2'), [ctx('s1'), { path: '/x' }], linkTable)).rejects.toThrow(RpcAccessError)
    await expect(assertRpcAccess('sessionAttachmentUrl', guestOf('s1'), [ctx(''), { path: '/x' }], linkTable)).rejects.toThrow(RpcAccessError)
    await expect(assertRpcAccess('assetCreateUrl', guestOf('s1'), [ctx('s1'), { path: '/x' }], linkTable)).rejects.toThrow(/not available to a guest/)
  })
})
