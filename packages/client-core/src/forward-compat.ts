import { z } from 'zod'

export function forwardCompatibleArray<Schema extends z.ZodTypeAny>(element: Schema) {
  return z.array(z.unknown()).transform((values) =>
    values.flatMap((value) => {
      const parsed = element.safeParse(value)
      return parsed.success ? [parsed.data as z.output<Schema>] : []
    }),
  )
}
