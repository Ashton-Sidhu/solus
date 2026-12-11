import { z } from 'zod'
import { COMPOSER_CONTEXT_MAX_RECORDS } from '../client/contracts/composerContext'
import { composerContextRecordSchema, type ComposerContextRecord } from '../../features/composer/composer-context'


const MAX_FRAGMENT_CHARS = 16_000_000
const HTML_WRAPPER_SLACK_CHARS = 4096

export interface ComposerContextClipboardFragment {
  readonly version: 1
  readonly source: { readonly environmentId: string; readonly threadId?: string; readonly messageId?: string }
  readonly records: readonly ComposerContextRecord[]
}

const sourceId = z.string().trim().min(1)

const fragmentSchema = z.object({
  version: z.literal(1),
  source: z.object({ environmentId: sourceId, threadId: sourceId.optional(), messageId: sourceId.optional() }),
  records: z
    .array(z.unknown())
    .max(COMPOSER_CONTEXT_MAX_RECORDS)
    .transform((records) =>
      records.flatMap((record) => {
        const parsed = composerContextRecordSchema.safeParse(record)
        return parsed.success ? [parsed.data] : []
      }),
    ),
})

export function encodeComposerContextFragment(fragment: ComposerContextClipboardFragment): string | null {
  const encoded = JSON.stringify(fragment)
  return encoded.length <= MAX_FRAGMENT_CHARS ? encoded : null
}


export function decodeComposerContextFragment(raw: string | null | undefined): ComposerContextClipboardFragment | null {
  if (!raw || raw.length > MAX_FRAGMENT_CHARS) return null
  try {
    const parsed = fragmentSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function decodeComposerContextClipboardHtml(html: string | null | undefined): ComposerContextClipboardFragment | null {
  if (!html || html.length > MAX_FRAGMENT_CHARS * 9 + HTML_WRAPPER_SLACK_CHARS) return null
  const match = /data-t3-context-fragment=(?:"([^"]+)"|'([^']+)')/.exec(html)
  const encoded = match?.[1] ?? match?.[2]
  if (!encoded) return null
  try {
    return decodeComposerContextFragment(decodeURIComponent(encoded))
  } catch {
    return null
  }
}
