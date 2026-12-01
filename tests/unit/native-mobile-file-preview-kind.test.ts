import { describe, expect, test } from 'bun:test'
import { fileMediaView, isMarkdownFile, resolveMarkdownRelativePath } from '../../apps/mobile/solus-core/features/files/lib/file-preview-kind'
import { decodeFilePreviewText, filePreviewKind } from '../../apps/mobile/packages/shared/src/filePreview'

describe('native file preview kind', () => {
  test('shows raster images and video inline, and opens SVG and PDF in the platform viewer', () => {
    // WHY: React Native draws raster images only; an SVG or a PDF in an image
    // view would render nothing.
    expect(fileMediaView('/repo/shot.PNG')).toBe('image')
    expect(fileMediaView('/repo/clip.mov')).toBe('video')
    expect(fileMediaView('/repo/logo.svg')).toBe('document')
    expect(fileMediaView('/repo/spec.pdf')).toBe('document')
    expect(fileMediaView('/repo/voice.m4a')).toBe('audio')
    expect(fileMediaView('/repo/src/index.ts')).toBeNull()
  })

  test('recognizes Markdown files for the preview mode', () => {
    expect(isMarkdownFile('docs/README.md')).toBe(true)
    expect(isMarkdownFile('notes.markdown')).toBe(true)
    expect(isMarkdownFile('src/md.ts')).toBe(false)
  })

  test('resolves Markdown links next to the file and keeps host-absolute paths', () => {
    expect(resolveMarkdownRelativePath('docs/guide/README.md', 'img/a.png')).toBe('docs/guide/img/a.png')
    expect(resolveMarkdownRelativePath('docs/guide/README.md', '../shared/b.png')).toBe('docs/shared/b.png')
    expect(resolveMarkdownRelativePath('docs/guide/README.md', './c.md')).toBe('docs/guide/c.md')
    expect(resolveMarkdownRelativePath('README.md', '../outside.png')).toBe('../outside.png')
    expect(resolveMarkdownRelativePath('docs/README.md', '/abs/d.png')).toBe('/abs/d.png')
    expect(resolveMarkdownRelativePath('docs/README.md', '~/e.png')).toBe('~/e.png')
  })
})

describe('native attachment preview kind', () => {
  test.each([
    ['deploy.sh', 'application/x-shellscript', 'text'],
    ['init.fish', 'application/x-fishscript', 'text'],
    ['App.TSX', 'Application/X-Tiled-TSX; charset=utf-8', 'text'],
    ['guide.mdx', 'application/x-genesis-32x-rom', 'markdown'],
    ['config.cts', 'application/typescript', 'text'],
    ['report.pl', 'application/x-perl', 'text'],
    ['Util.pm', 'application/x-perl', 'text'],
    ['fields.awk', 'application/x-awk', 'text'],
    ['setup.csh', 'application/x-csh', 'text'],
  ])('previews %s with MIME type %s', (name, mimeType, kind) => {
    const options = { richDocuments: false }
    expect(filePreviewKind({ name, mimeType }, options)).toBe(kind)
    for (const generic of ['', 'application/octet-stream', 'binary/octet-stream']) {
      expect(filePreviewKind({ name, mimeType: generic }, options)).toBe(kind)
    }
  })

  test('does not treat other files with colliding MIME types as source', () => {
    expect(filePreviewKind({ name: 'game.32x', mimeType: 'application/x-genesis-32x-rom' })).toBe('unsupported')
    expect(filePreviewKind({ name: 'tileset.bin', mimeType: 'application/x-tiled-tsx' })).toBe('unsupported')
    expect(filePreviewKind({ name: 'guide.mdx', mimeType: 'application/pdf' })).toBe('pdf')
  })

  test('rejects binary and invalid UTF-8 bytes on the source preview path', () => {
    expect(decodeFilePreviewText(new TextEncoder().encode('print "hello";\n')).text).toBe('print "hello";\n')
    expect(() => decodeFilePreviewText(Uint8Array.of(0, 1, 2))).toThrow('binary data')
    expect(() => decodeFilePreviewText(Uint8Array.of(0xff))).toThrow('not UTF-8 text')
  })
})
