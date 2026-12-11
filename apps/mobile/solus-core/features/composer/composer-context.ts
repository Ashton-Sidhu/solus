import { z } from 'zod'
import type { AssistantCitation } from '../../lib/client/contracts/assistantCitations'
import { COMPOSER_CONTEXT_MAX_RECORDS } from '../../lib/client/contracts/composerContext'

export const COMPOSER_CONTEXT_KINDS = [
  'image',
  'file',
  'terminal',
  'element',
  'preview-annotation',
  'review-comment',
  'mention',
  'skill',
  'thread',
  'environment',
  'response',
] as const

export const COMPOSER_CONTEXT_LABEL_MAX_CHARS = 200
const CONTEXT_ID_PATTERN = /^[a-z0-9_-]{1,128}$/i
const CONTEXT_KIND_PATTERN = /^[a-z][a-z0-9-]{0,39}$/
const MAX_SERIALIZED_CHARS = 16_000_000

const contextId = z.string().regex(CONTEXT_ID_PATTERN)
const label = z.string().max(COMPOSER_CONTEXT_LABEL_MAX_CHARS)
const nonEmpty = (max: number) => z.string().trim().min(1).max(max)
const bounded = (max: number) => z.string().max(max)
const short = bounded(2_048)
const nullableShort = short.nullable()
const count = z.number().int().nonnegative()

const base = { version: z.literal(1), contextId, label }

const attachmentBinding = {
  attachmentId: contextId,
  name: nonEmpty(255),
  mimeType: nonEmpty(100),
  sizeBytes: count,
}

const elementDetails = z.object({
  pageUrl: short,
  pageTitle: nullableShort,
  tagName: nonEmpty(255),
  selector: nullableShort,
  htmlPreview: bounded(8_000),
  componentName: nullableShort,
  source: z
    .object({
      functionName: nullableShort,
      fileName: nullableShort,
      lineNumber: count.nullable(),
      columnNumber: count.nullable(),
    })
    .nullable(),
  styles: bounded(8_000),
})
export type ElementContextDetails = z.infer<typeof elementDetails>

const pullRequestMetadata = z.object({
  number: z.number().int().positive(),
  title: short,
  url: short,
  headBranch: short,
  baseBranch: short,
  state: z.enum(['open', 'closed', 'merged']),
  isDraft: z.boolean(),
})
export type PullRequestContextMetadata = z.infer<typeof pullRequestMetadata>

const citation = z.object({
  version: z.literal(1),
  environmentId: z.string().min(1),
  threadId: z.string().min(1),
  messageId: z.string().min(1),
  text: z.string().min(1),
  comment: z.string().optional(),
  start: count,
  end: count,
  prefix: z.string(),
  suffix: z.string(),
}) satisfies z.ZodType<AssistantCitation>

const imageRecord = z.object({ ...base, kind: z.literal('image'), ...attachmentBinding })
const fileRecord = z.object({ ...base, kind: z.literal('file'), ...attachmentBinding })
const terminalRecord = z
  .object({
    ...base,
    kind: z.literal('terminal'),
    terminalId: nonEmpty(255),
    terminalLabel: nonEmpty(255),
    lineStart: count,
    lineEnd: count,
    text: bounded(64_000),
  })
  .refine((record) => record.lineEnd >= record.lineStart)
const elementRecord = z.object({ ...base, kind: z.literal('element'), ...elementDetails.shape })
const previewAnnotationRecord = z.object({
  ...base,
  kind: z.literal('preview-annotation'),
  annotationId: short,
  pageUrl: short,
  pageTitle: nullableShort,
  comment: bounded(8_000),
  targetSummary: short,
  styleChanges: z.array(short).max(200),
  elements: z.array(elementDetails).max(50).optional(),
  elementIds: z.array(short).max(50).optional(),
  regionCount: count.optional(),
  strokeCount: count.optional(),
  styleChangeDetails: z
    .array(
      z.object({
        targetId: short,
        selector: nullableShort,
        property: short,
        previousValue: bounded(8_000),
        value: bounded(8_000),
      }),
    )
    .max(200)
    .optional(),
  screenshotContextId: contextId.optional(),
})
const reviewCommentRecord = z
  .object({
    ...base,
    kind: z.literal('review-comment'),
    sectionId: nonEmpty(255),
    sectionTitle: short,
    filePath: nonEmpty(2_048),
    startIndex: count,
    endIndex: count,
    rangeLabel: short,
    text: bounded(16_000),
    diff: bounded(32_000),
    fenceLanguage: bounded(64).optional(),
    pullRequest: pullRequestMetadata.optional(),
  })
  .refine((record) => record.endIndex >= record.startIndex)
const mentionRecord = z.object({ ...base, kind: z.literal('mention'), path: nonEmpty(2_048) })
const skillRecord = z.object({ ...base, kind: z.literal('skill'), name: nonEmpty(255) })
const threadRecord = z.object({
  ...base,
  kind: z.literal('thread'),
  environmentId: z.string().min(1),
  threadId: z.string().min(1),
  title: label,
})
const environmentRecord = z.object({ ...base, kind: z.literal('environment'), environmentId: z.string().min(1) })
const responseRecord = z.object({
  ...base,
  kind: z.literal('response'),
  citation,
  itemId: z.string().min(1),
  subagents: z
    .array(z.object({ threadId: z.string().min(1), title: label, environmentId: z.string().min(1).optional() }))
    .max(20)
    .optional(),
})

const knownRecord = z.union([
  imageRecord,
  fileRecord,
  terminalRecord,
  elementRecord,
  previewAnnotationRecord,
  reviewCommentRecord,
  mentionRecord,
  skillRecord,
  threadRecord,
  environmentRecord,
  responseRecord,
])

type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue }

const jsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), z.record(z.string(), jsonValue)]),
)

const unknownRecord = z.object({
  ...base,
  kind: z
    .string()
    .regex(CONTEXT_KIND_PATTERN)
    .refine((kind) => !(COMPOSER_CONTEXT_KINDS as readonly string[]).includes(kind)),
  payload: jsonValue.refine((payload) => JSON.stringify(payload).length <= 64_000),
})

export const composerContextRecordSchema = z.union([knownRecord, unknownRecord])

export type ReviewCommentContextRecord = z.infer<typeof reviewCommentRecord>
export type ThreadContextRecord = z.infer<typeof threadRecord>
export type KnownComposerContextRecord = z.infer<typeof knownRecord>
export type UnknownComposerContextRecord = z.infer<typeof unknownRecord>
export type ComposerContextRecord = KnownComposerContextRecord | UnknownComposerContextRecord

export interface ComposerContext {
  readonly version: 1
  readonly records: readonly ComposerContextRecord[]
}

export function parseComposerContextRecords(value: unknown): ComposerContextRecord[] | null {
  if (!Array.isArray(value) || value.length > COMPOSER_CONTEXT_MAX_RECORDS) return null
  try {
    if (JSON.stringify(value).length > MAX_SERIALIZED_CHARS) return null
  } catch {
    return null
  }
  const records = value.flatMap((item) => {
    const parsed = composerContextRecordSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  return new Set(records.map((record) => record.contextId)).size === records.length ? records : null
}

export const composerContextSchema = z
  .object({ version: z.literal(1), records: z.unknown() })
  .transform((value, context): ComposerContext => {
    const records = parseComposerContextRecords(value.records)
    if (records === null) {
      context.addIssue({ code: 'custom', message: 'invalid composer context records' })
      return z.NEVER
    }
    return { version: 1, records }
  })

export function parseComposerContext(value: unknown): ComposerContext | undefined {
  const parsed = composerContextSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

