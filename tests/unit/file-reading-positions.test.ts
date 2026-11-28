import { expect, test } from 'bun:test'
import { FileReadingPositions } from '@solus/client-core/file-reading-positions'
import { readPositionedFile, textPagePositions } from '@solus/workspace-ui/components/files/lib/reading-position'
import type { FilePreviewRequest, FilePreviewResult } from '@solus/contracts/types'

test('switching files or sessions restores independent positions within a bounded cache', () => {
  const positions = new FileReadingPositions<number>(3)
  positions.set('session-a/file-one', 10)
  positions.set('session-a/file-two', 20)
  positions.set('session-b/file-one', 30)
  expect(positions.get('session-a/file-one')).toBe(10)
  expect(positions.get('session-b/file-one')).toBe(30)
  positions.set('session-b/file-two', 40)
  expect(positions.get('session-a/file-two')).toBeUndefined()
  expect(positions.get('session-a/file-one')).toBe(10)
  expect(positions.get('session-b/file-two')).toBe(40)
})


test('a saved large-file page yields to a line citation or changed revision', async () => {
  const scope = 'host/checkout/session'
  const file = 'large.txt'
  const key = JSON.stringify([scope, file])
  const requests: NonNullable<FilePreviewRequest['textPage']>[] = []
  const read = async (request: NonNullable<FilePreviewRequest['textPage']>): Promise<FilePreviewResult> => {
    requests.push(request)
    if (request.revision === 'old') return { ok: false, path: file, error: 'The file changed.' }
    return {
      ok: true, kind: 'text', path: file, displayPath: file, contents: 'page', size: 1_048_577,
      isReadOnly: true, page: { index: request.index, count: 40, revision: 'current' },
    }
  }
  textPagePositions.set(key, { index: 3, revision: 'current' })
  expect(await readPositionedFile(read, scope, key, undefined)).toMatchObject({ ok: true, page: { index: 3 } })
  await readPositionedFile(read, scope, key, 200)
  textPagePositions.set(key, { index: 3, revision: 'old' })
  expect(await readPositionedFile(read, scope, key, undefined)).toMatchObject({ ok: true, page: { index: 0 } })
  expect(requests).toEqual([
    { index: 3, revision: 'current' }, { index: 0, line: 200 }, { index: 3, revision: 'old' }, { index: 0 },
  ])
})
