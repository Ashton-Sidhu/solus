import { isLocalLoopbackHost } from './hostClassification'

const LOOPBACK_PREFIX_PATTERN = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::|\/|$)/i

type PreviewUrlNormalizationReason = 'empty' | 'parse' | 'unsupported-protocol'

function previewUrlNormalizationError(input: {
  readonly inputLength: number
  readonly reason: PreviewUrlNormalizationReason
  readonly protocol?: string | undefined
  readonly cause?: unknown
}): Error {
  const protocol = input.protocol === undefined ? '' : `: ${input.protocol}`
  const error = new Error(
    `Invalid preview URL (${input.reason}${protocol}; input length ${input.inputLength}). Use an http(s) URL or a schemeless host such as localhost:5173. With preview_open, omit url when creating a new tab to open a blank tab.`,
    input.cause === undefined ? undefined : { cause: input.cause },
  )
  error.name = 'PreviewUrlNormalizationError'
  return Object.assign(error, {
    kind: 'PreviewUrlNormalizationError',
    inputLength: input.inputLength,
    reason: input.reason,
    protocol: input.protocol,
  })
}

function previewUrlProtocol(rawUrl: string): string | undefined {
  return /^([A-Za-z][A-Za-z\d+.-]*):/.exec(rawUrl)?.[1]?.toLowerCase().concat(':')
}

const URL_SCHEME_WITH_AUTHORITY_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i

const KNOWN_NON_WEB_SCHEMES: ReadonlySet<string> = new Set([
  'about:',
  'blob:',
  'chrome:',
  'data:',
  'file:',
  'ftp:',
  'javascript:',
  'mailto:',
  'sms:',
  'ssh:',
  'tel:',
  'view-source:',
  'ws:',
  'wss:',
])

export function normalizePreviewUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (trimmed.length === 0) {
    throw previewUrlNormalizationError({ inputLength: rawUrl.length, reason: 'empty' })
  }
  const explicitProtocol = previewUrlProtocol(trimmed)
  if (explicitProtocol !== undefined && KNOWN_NON_WEB_SCHEMES.has(explicitProtocol)) {
    throw previewUrlNormalizationError({
      inputLength: rawUrl.length,
      reason: 'unsupported-protocol',
      protocol: explicitProtocol,
    })
  }
  const useHttp = LOOPBACK_PREFIX_PATTERN.test(trimmed)
  const hasExplicitScheme = URL_SCHEME_WITH_AUTHORITY_PATTERN.test(trimmed)
  const candidate = hasExplicitScheme ? trimmed : `${useHttp ? 'http' : 'https'}://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch (cause) {
    throw previewUrlNormalizationError({
      inputLength: rawUrl.length,
      reason: 'parse',
      protocol: previewUrlProtocol(candidate),
      cause,
    })
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw previewUrlNormalizationError({
      inputLength: rawUrl.length,
      reason: 'unsupported-protocol',
      protocol: parsed.protocol,
    })
  }
  if (!hasExplicitScheme && !useHttp && isLocalLoopbackHost(parsed.hostname)) {
    return new URL(`http://${trimmed}`).href
  }
  return parsed.href
}
