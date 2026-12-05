import type { AnyExtension } from '@tiptap/core'
import { documentExtensions, markdownExtensions, type DocumentBlockViews } from '@solus/document-model/schema'
import { DocumentTable } from '@solus/document-model/table'
import { lowlight } from '../../../lib/lowlight'
import { DocCallout } from '../calloutView'
import { DocCodeBlock } from '../codeBlockView'
import { FrontMatterExtension } from '../frontMatterExtension'
import { createDocumentImageView, type ImageSourceResolver } from './document-image-view'

export function editorSchemaExtensions(
  resolveImage: ImageSourceResolver,
  documentBlocks?: DocumentBlockViews,
): AnyExtension[] {
  const views = {
    frontMatter: FrontMatterExtension,
    codeBlock: DocCodeBlock.configure({ lowlight }),
    callout: DocCallout,
    image: createDocumentImageView(resolveImage),
    table: DocumentTable.configure({ resizable: true, handleWidth: 5.5, cellMinWidth: 96 }),
  }
  return documentBlocks ? documentExtensions({ ...views, ...documentBlocks }) : markdownExtensions(views)
}
