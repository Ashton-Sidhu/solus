export const ASSISTANT_CITATION_MAX_TEXT_LENGTH = 8_000

export const ASSISTANT_CITATION_MAX_COMMENT_LENGTH = 8_000

export const ASSISTANT_CITATION_CONTEXT_LENGTH = 32;

export const ASSISTANT_CITATION_MAX_ID_LENGTH = 4_096

export interface AssistantCitation {
  readonly version: 1
  readonly environmentId: string
  readonly threadId: string
  readonly messageId: string
  readonly text: string
  readonly comment?: string
  readonly start: number
  readonly end: number
  readonly prefix: string
  readonly suffix: string
}
