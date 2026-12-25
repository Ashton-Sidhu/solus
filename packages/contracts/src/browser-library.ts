import { z } from 'zod'

export function findInBrowser(text: string, backwards = false) {
  return { kind: 'evaluate', expression: `window.find(${JSON.stringify(text.slice(0, 512))},false,${backwards},true,false,false,false)` } as const
}

export function browserWebUrl(value: string): string | null {
  if (value.length > 4096) return null
  try {
    const url = new URL(value)
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return null
    return url.href
  } catch {
    return null
  }
}

const collection = z.enum(['project', 'personal', 'imported', 'history', 'closed'])
const url = z.string().max(4096).refine(value => browserWebUrl(value) !== null, 'Enter an HTTP or HTTPS address without credentials.')
export const bookmarkFields = {
  url,
  title: z.string().trim().max(512),
  folder: z.string().trim().max(256),
  description: z.string().trim().max(1024),
  favorite: z.boolean(),
}
export const browserLibrarySchema = z.object({
  projectId: z.string().min(1).max(256).optional(),
  projectRoot: z.string().max(4096).optional(),
  profileId: z.string().max(128).optional(),
  query: z.string().max(512).optional(),
  collection: collection.optional(),
  offset: z.number().int().min(0).max(1000000).optional(),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('list'), startPage: z.boolean().optional() }),
    z.object({ kind: z.literal('save'), collection: z.enum(['personal','project']), previous: z.object({ collection: z.enum(['personal','project']), url }).optional(), ...bookmarkFields }),
    z.object({ kind: z.literal('remove'), collection, url }),
    z.object({ kind: z.literal('clearHistory') }),
  ]),
})

export type LibraryRequest = z.infer<typeof browserLibrarySchema>
export type LibraryScope = Pick<LibraryRequest, 'projectId' | 'projectRoot' | 'profileId'>
export type LibraryCollection = z.infer<typeof collection>
export type LibraryAction = LibraryRequest['action']
export type Bookmark = Pick<Extract<LibraryAction, { kind: 'save' }>, keyof typeof bookmarkFields>
export interface LibraryItem extends Bookmark {
  collection: LibraryCollection
  updatedAt: number
  visits: number
}
export interface LibraryResult {
  items: LibraryItem[]
  more: boolean
  favicons?: Record<string, string>
}

export function pageBookmark(url: string, title: string): Bookmark {
  return { url, title: (title || url).slice(0, 512), folder: '', description: '', favorite: false }
}

export const bookmarkImportSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }),
  z.object({ kind: z.literal('disconnect') }),
  z.object({ kind: z.literal('import'), sourceId: z.string().max(128), mirror: z.boolean() }),
  z.object({ kind: z.literal('html'), html: z.string().max(1024 * 1024) }),
])
export type BookmarkImport = z.infer<typeof bookmarkImportSchema>
export interface BookmarkSources {
  sources: { id: string; label: string }[]
  mirror?: { id: string; label: string; updatedAt: number }
  imported?: number
  warning?: string
}
