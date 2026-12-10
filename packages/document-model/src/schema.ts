import type { AnyExtension, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import CodeBlock from '@tiptap/extension-code-block'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { FrontMatter } from './front-matter'
import { DocumentImage, InlineImage } from './image'
import { DocumentTable } from './table'
import { ArtifactEmbed, HtmlBlock, MermaidBlock } from './blocks'
import { PersonReference } from './person-reference'
import { Callout } from './callout'

export const DOCUMENT_SCHEMA_VERSION = 4

export interface MarkdownNodeViews {
  frontMatter?: Node
  codeBlock?: Node
  image?: Node
  inlineImage?: Node
  table?: Node
  callout?: Node
}

export interface DocumentBlockViews {
  personReference?: Node
  artifactEmbed?: Node
  htmlBlock?: Node
  mermaidBlock?: Node
}

export type DocumentNodeViews = MarkdownNodeViews & DocumentBlockViews

function viewOr(base: Node, view: Node | undefined): Node {
  if (!view) return base
  if (view.name !== base.name) throw new Error(`The ${view.name} view cannot replace the ${base.name} node.`)
  return view
}

export function markdownExtensions(views: MarkdownNodeViews = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      codeBlock: false,
      trailingNode: false,
      undoRedo: false,
      dropcursor: false,
      link: { openOnClick: false, autolink: true },
    }),
    viewOr(FrontMatter, views.frontMatter),
    viewOr(CodeBlock, views.codeBlock),
    viewOr(Callout, views.callout),
    TaskList,
    TaskItem.configure({ nested: true }),
    viewOr(DocumentImage, views.image).configure({ allowBase64: true }),
    viewOr(InlineImage, views.inlineImage).configure({ allowBase64: true }),
    viewOr(DocumentTable, views.table),
    TableRow,
    TableHeader,
    TableCell,
  ]
}

export function documentExtensions(views: DocumentNodeViews = {}): AnyExtension[] {
  return [
    ...markdownExtensions(views),
    viewOr(PersonReference, views.personReference),
    viewOr(ArtifactEmbed, views.artifactEmbed),
    viewOr(HtmlBlock, views.htmlBlock),
    viewOr(MermaidBlock, views.mermaidBlock),
  ]
}
