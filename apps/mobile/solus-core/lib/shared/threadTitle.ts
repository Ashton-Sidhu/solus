import { collectComposerModelMentions } from '../client/composerModelMentions'
import {
  ASSISTANT_CITATION_CONTEXT_LENGTH,
  ASSISTANT_CITATION_MAX_COMMENT_LENGTH,
  ASSISTANT_CITATION_MAX_ID_LENGTH,
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
} from '../client/contracts/assistantCitations'
import { parseAssistantCitationHref } from './assistantCitations'
import { parseComposerContextHref } from './composerContextReferences'
import { parseMarkdownFileLink } from './markdownLinks'
import { fileBasename } from './path'

const CITATION_HREF_PREFIX = 't3-citation://v1/'
const MAX_CITATION_HREF_LENGTH =
  9 *
    (ASSISTANT_CITATION_MAX_TEXT_LENGTH +
      ASSISTANT_CITATION_MAX_COMMENT_LENGTH +
      3 * ASSISTANT_CITATION_MAX_ID_LENGTH +
      2 * ASSISTANT_CITATION_CONTEXT_LENGTH) +
  1_000
const CITATION_LINK = new RegExp(
  String.raw`\[Assistant quote\]\((${CITATION_HREF_PREFIX}[^\s)]{1,${MAX_CITATION_HREF_LENGTH - CITATION_HREF_PREFIX.length}})\)`,
  'g',
)

const CONTEXT_LINK = /(!?)\[([^[\]\n]{0,512})\]\((t3-context:\/\/v1\/[^\s)]{1,200})\)/g
const CONTEXT_LABEL_MAX_CHARS = 200

const FILE_LINK_TOKEN = /(^|\s)\[((?:\\.|[^\]\\]){0,512})\]\(([^)\s]+)\)(?=\s)/g
const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/
const URI_OR_ROOTED_PATH = /^(?:[a-z][a-z\d+.-]*:|[\\/])/i

function assistantCitationsToPlainText(prompt: string): string {
  return prompt.replace(CITATION_LINK, (source: string, href: string) => {
    const citation = parseAssistantCitationHref(href)
    if (!citation) return source
    return citation.comment === undefined ? citation.text : `${citation.text}\nComment: ${citation.comment}`
  })
}

function contextLabel(label: string, kind: string): string {
  const normalized = label.replace(/[[\]\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim()
  let end = CONTEXT_LABEL_MAX_CHARS
  const before = normalized.charCodeAt(end - 1)
  const after = normalized.charCodeAt(end)
  if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end--
  const cleaned = normalized.slice(0, end)
  return cleaned.length > 0 ? cleaned : kind
}

function encodeMarkdownLinkDestination(path: string): string {
  return encodeURI(path)
    .replaceAll('(', '%28')
    .replaceAll(')', '%29')
    .replaceAll('&', '%26')
    .replaceAll('#', '%23')
    .replaceAll('?', '%3F')
    .replaceAll('\\', '%5C')
}

function fileLinkPath(encodedDestination: string, decodedPath: string): string {
  if (!encodedDestination.startsWith('./')) return decodedPath
  const bare = decodedPath.slice(2)
  const needsDotSlash = bare.length > 0 && !parseMarkdownFileLink(encodeMarkdownLinkDestination(bare)) && !URI_OR_ROOTED_PATH.test(bare)
  return needsDotSlash && encodeMarkdownLinkDestination(bare) === encodedDestination.slice(2) ? bare : decodedPath
}

function fileLinksToPlainText(text: string): string {
  const padded = `${text} `
  let result = ''
  let cursor = 0
  for (const match of padded.matchAll(FILE_LINK_TOKEN)) {
    const prefix = match[1] ?? ''
    const label = (match[2] ?? '').replace(/\\(.)/g, '$1')
    const encodedPath = match[3] ?? ''
    let path = encodedPath
    try {
      path = decodeURIComponent(encodedPath)
    } catch {}
    path = fileLinkPath(encodedPath, path)
    const separatorIndex = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
    const basename = separatorIndex >= 0 ? path.slice(separatorIndex + 1) : path
    if (!path || (URI_SCHEME.test(path) && !WINDOWS_DRIVE_PATH.test(path)) || label !== basename) continue
    const start = (match.index ?? 0) + prefix.length
    result += text.slice(cursor, start) + fileBasename(path)
    cursor = start + match[0].length - prefix.length
  }
  return result + text.slice(cursor)
}

function modelMentionsAsSlugs(value: string): string {
  let result = ''
  let cursor = 0
  for (const mention of collectComposerModelMentions(value)) {
    result += value.slice(cursor, mention.start) + mention.model
    cursor = mention.end
  }
  return result + value.slice(cursor)
}

export function threadTitleTextFromPrompt(value: string, attachedImagesLabel: (count: number) => string): string {
  const imageIds = new Set<string>()
  let prose = value
  if (value.includes('](t3-context:')) {
    prose = ''
    let cursor = 0
    for (const match of value.matchAll(CONTEXT_LINK)) {
      const parsed = parseComposerContextHref(match[3]!)
      if (!parsed) continue
      let replacement = contextLabel(match[2]!, parsed.kind)
      if (parsed.kind === 'image') {
        imageIds.add(parsed.contextId)
        replacement = ''
      }
      prose += value.slice(cursor, match.index) + replacement
      cursor = match.index + match[0].length
    }
    prose += value.slice(cursor)
  }
  const normalized = assistantCitationsToPlainText(modelMentionsAsSlugs(fileLinksToPlainText(prose)))
    .trim()
    .replace(/\s+/gu, ' ')
    .normalize('NFC')
  return normalized || (imageIds.size > 0 ? attachedImagesLabel(imageIds.size) : '')
}
