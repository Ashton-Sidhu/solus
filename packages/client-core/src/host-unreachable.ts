import { z } from 'zod'

export type UnreachableCause =
  | 'insecure-blocked'
  | 'timeout'
  | 'refused'
  | 'other'

const errorDetailSchema = z.object({
  code: z.string().optional().catch(undefined),
  message: z.string().optional().catch(undefined),
}).catch({})

export function failureText(error: Error): string {
  const cause = errorDetailSchema.parse(error.cause)
  const causeText = cause.message ?? cause.code
  return causeText && !error.message.includes(causeText) ? `${error.message}: ${causeText}` : error.message
}

export function unreachableCause(error: Error, timedOut: boolean): UnreachableCause {
  if (timedOut || error.name === 'TimeoutError') return 'timeout'
  const text = failureText(error)
  if (/App Transport Security|-1022\b/i.test(text)) return 'insecure-blocked'
  const codes = [errorDetailSchema.parse(error).code, errorDetailSchema.parse(error.cause).code]
  if (codes.includes('ECONNREFUSED') || codes.includes('ConnectionRefused') || /ECONNREFUSED|connection refused/i.test(text)) return 'refused'
  return 'other'
}
