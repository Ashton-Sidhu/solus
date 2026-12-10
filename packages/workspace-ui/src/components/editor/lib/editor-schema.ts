import type { AnyExtension } from '@tiptap/core'
import { documentExtensions, markdownExtensions, type DocumentBlockViews } from '@solus/document-model/schema'
import { DocumentTable } from '@solus/document-model/table'
import { lowlight } from '../../../lib/lowlight'
import { DocCallout } from '../calloutView'
import { DocCodeBlock } from '../codeBlockView'
import { FrontMatterExtension } from '../frontMatterExtension'
import { createDocumentImageViews, type DocumentImageViewOptions } from './document-image-view'

export function editorSchemaExtensions(
  imageView: DocumentImageViewOptions,
  documentBlocks?: DocumentBlockViews,
): AnyExtension[] {
  const views = {
    frontMatter: FrontMatterExtension,
    codeBlock: DocCodeBlock.configure({ lowlight }),
    callout: DocCallout,
    ...createDocumentImageViews(imageView),
    table: DocumentTable.configure({ resizable: true, handleWidth: 5.5, cellMinWidth: 96 }),
  }
  return documentBlocks ? documentExtensions({ ...views, ...documentBlocks }) : markdownExtensions(views)
}
