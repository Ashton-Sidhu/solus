import * as Y from 'yjs'
import { getSchema } from '@tiptap/core'
import type { Schema } from '@tiptap/pm/model'
import { prosemirrorToYXmlFragment, updateYFragment, yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap'
import { documentExtensions } from '@solus/document-model/schema'
import { parseDocumentMarkdown, serializeDocumentMarkdown } from '@solus/document-model/markdown'
import { DOCUMENT_LIVE_FIELD } from '@solus/contracts/work-live'
import type { WorkType } from '@solus/contracts/types'


export function isLiveWorkType(type: WorkType): boolean {
  return type === 'doc'
}

let schema: Schema | null = null

function documentSchema(): Schema {
  schema ??= getSchema(documentExtensions())
  return schema
}

export function seedLiveDoc(content: string): Y.Doc {
  const doc = new Y.Doc()
  doc.transact(() => {
    prosemirrorToYXmlFragment(documentSchema().nodeFromJSON(parseDocumentMarkdown(content)), doc.getXmlFragment(DOCUMENT_LIVE_FIELD))
  })
  return doc
}

export function projectLiveDoc(live: Y.Doc): string {
  return serializeDocumentMarkdown(yXmlFragmentToProseMirrorRootNode(live.getXmlFragment(DOCUMENT_LIVE_FIELD), documentSchema()).toJSON())
}

export function absorbIntoLiveDoc(live: Y.Doc, content: string, origin: string): void {
  const node = documentSchema().nodeFromJSON(parseDocumentMarkdown(content))
  live.transact(() => {
    updateYFragment(live, live.getXmlFragment(DOCUMENT_LIVE_FIELD), node, { mapping: new Map(), isOMark: new Map() })
  }, origin)
}
