import { z } from 'zod'
import { catalogCategoryIdSchema, integrationUrlSchema, type CatalogEntry } from './integration-types'
import bundledCatalog from './integration-catalog.json'


export const solusCatalogEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  kind: z.literal('mcp'),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(500),
  domain: z.string().trim().min(1),
  categories: z.array(catalogCategoryIdSchema).min(1),
  url: integrationUrlSchema,
  icon: z.string().url().optional(),
  authHelp: z.string().url().optional(),
  sources: z.array(z.string().url()).min(1),
}).strict()
export type SolusCatalogEntry = z.infer<typeof solusCatalogEntrySchema>

export const solusCatalogSchema = z.object({
  version: z.literal(1),
  entries: z.array(solusCatalogEntrySchema),
}).strict()
export type SolusCatalog = z.infer<typeof solusCatalogSchema>

export const BUNDLED_SOLUS_CATALOG: SolusCatalog = solusCatalogSchema.parse(bundledCatalog)

export function solusCatalogEntry(entry: SolusCatalogEntry): CatalogEntry {
  const listed: CatalogEntry = {
    id: `solus:${entry.id}`,
    kind: 'mcp',
    slug: entry.id,
    name: entry.name,
    description: entry.description,
    domain: entry.domain,
    categories: entry.categories,
    popularity: null,
    url: entry.url,
    source: 'solus',
  }
  if (entry.icon) listed.icon = entry.icon
  if (entry.authHelp) listed.authHelp = entry.authHelp
  return listed
}
