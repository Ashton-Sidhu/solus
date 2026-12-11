import { z } from 'zod'

export const apiDatetimeSchema = z.iso.datetime({ offset: true })

export const apiVersionSchema = z.string().min(1).max(128)
  .meta({ description: 'The version of the record. Send it in If-Match, in double quotation marks. Do not compare two versions to find the newer one.' })

export const apiPageSchema = <T extends z.ZodType>(item: T) => z.object({
  items: z.array(item).max(200),
  nextCursor: z.string().max(2048).nullable().meta({ description: 'The `cursor` of the next page. It is null on the last page.' }),
})

export const apiCompleteListSchema = <T extends z.ZodType>(item: T) => z.object({
  items: z.array(item),
  nextCursor: z.null().meta({ description: 'Always null: the list is complete and has one page.' }),
})
