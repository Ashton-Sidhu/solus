import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { isExternalCheckoutPath, listLinkedCheckoutFolders, resolveCheckoutLink } from '@solus/server/files/checkout-links'

test('linked folders keep their checkout names, omit cycles and obey the listing limit', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'solus-checkout-links-'))
  try {
    const root = join(sandbox, 'checkout')
    const outside = join(sandbox, 'outside')
    await mkdir(join(root, 'src'), { recursive: true })
    await mkdir(join(outside, 'empty'), { recursive: true })
    await mkdir(join(outside, '.git'))
    await writeFile(join(outside, 'file.txt'), 'linked contents')
    await symlink(join(outside, '.git'), join(outside, 'metadata'))
    await symlink(outside, join(root, 'src', 'data'))
    await symlink(root, join(outside, 'cycle'))
    await symlink(join(root, 'src'), join(outside, 'reentry'))
    const listed = await listLinkedCheckoutFolders(root, ['', 'src'], 20)
    expect(listed.linkedDirectories).toEqual(['src/data/'])
    expect(listed.files).toEqual(['src/data/file.txt'])
    expect(listed.folders).toEqual(['src/data/', 'src/data/empty/'])
    expect(await resolveCheckoutLink(root, join(root, 'src/data/file.txt'), null)).toMatchObject({
      target: await realpath(join(outside, 'file.txt')), hasExternalParent: true,
    })
    await expect(resolveCheckoutLink(root, join(root, 'src/data/file.txt'), root)).rejects.toThrow('shared checkout')
    await expect(resolveCheckoutLink(root, join(root, 'src/data/cycle'), null)).rejects.toThrow('ancestor')
    expect(await isExternalCheckoutPath(root, join(root, 'src/data/new.txt'))).toBe(true)
    expect(await isExternalCheckoutPath(root, join(root, 'src/new.txt'))).toBe(false)
    const limited = await listLinkedCheckoutFolders(root, ['', 'src'], 1)
    expect(limited).toMatchObject({ truncated: true, folders: ['src/data/'], files: [] })
  } finally {
    await rm(sandbox, { force: true, recursive: true })
  }
})
