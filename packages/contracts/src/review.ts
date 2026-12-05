import type { AgentId, ReasoningEffort } from './types'



export interface ReviewContext {
  key: string
  branch: string
  targetBranch: string
  baseSha: string
  headSha: string
  repoRoot: string
}

export type ReviewTarget =
  | { kind: 'working-tree' }
  | { kind: 'session'; sessionId?: string }
  | { kind: 'branch'; targetBranch?: string }
  | {
      kind: 'pr'
      host: string
      owner: string
      repo: string
      number: number
      url?: string
      baseSha?: string
      headSha?: string
    }

export type ReviewGuideTarget = Exclude<ReviewTarget, { kind: 'session' }>

export interface ReviewGuideReference {
  target: ReviewGuideTarget
  key: string
  agent: AgentId
  model: string | null
  reasoningEffort: ReasoningEffort | null
  changeFingerprint?: string
}

export interface ReviewGuideRequestOptions {
  agent?: AgentId
  model?: string | null
  reasoningEffort?: ReasoningEffort | null
  instructions?: string
  reportSessionLifecycle?: boolean
  target?: ReviewGuideTarget
  scope?: 'branch'
}

export type ReviewCommandMode = 'working-tree' | 'session' | 'branch' | 'pr'

export interface ReviewCommand {
  mode: ReviewCommandMode
  argument?: string
  context?: string
}

export function parseReviewCommand(input: string): ReviewCommand | null {
  const trimmed = input.trim()
  const lineBreak = trimmed.indexOf('\n')
  const commandLine = lineBreak === -1 ? trimmed : trimmed.slice(0, lineBreak)
  const context = lineBreak === -1 ? '' : trimmed.slice(lineBreak + 1).trim()
  const match = commandLine.match(/^\/(review-guide|review(?::(?:working-tree|branch|pr))?)(?:[ \t]+(.+))?$/)
  if (!match) return null
  const mode: ReviewCommandMode = match[1] === 'review-guide'
    ? 'session'
    : match[1] === 'review:branch'
      ? 'branch'
      : match[1] === 'review:pr'
        ? 'pr'
        : 'working-tree'
  const argument = match[2]?.trim()
  if (match[1] === 'review' && argument && !/^https?:\/\//i.test(argument)) return null
  const command: ReviewCommand = { mode: argument && match[1] === 'review' ? 'pr' : mode }
  if (argument) command.argument = argument
  if (context) command.context = context
  return command
}

export function reviewGuideKeyForTarget(
  target: ReviewGuideTarget,
  branch: string,
): string {
  switch (target.kind) {
    case 'working-tree':
      return `working-tree-${branch.replace(/\//g, '__')}`
    case 'branch':
      return branch.replace(/\//g, '__')
    case 'pr':
      return reviewGuideTargetId(target).replace(/[^a-zA-Z0-9._-]/g, '-')
  }
}

export function reviewGuideTargetId(target: ReviewTarget): string {
  switch (target.kind) {
    case 'working-tree':
      return 'working-tree'
    case 'session':
      return `session-${target.sessionId ?? 'current'}`
    case 'branch':
      return `branch-${target.targetBranch ?? 'default'}`
    case 'pr':
      return `pr-${prIdentityPart(target.host)}-${prIdentityPart(target.owner)}-${prIdentityPart(target.repo)}-${target.number}`
  }
}

function prIdentityPart(value: string): string {
  return encodeURIComponent(value.toLowerCase())
    .replace(/[!'()*~_-]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%/g, '_')
}

export interface ReviewGuide {
  version: 1
  key: string
  target?: ReviewGuideTarget
  headSha: string
  baseSha: string
  changeFingerprint?: string
  generatedAt?: string
  title: string
  summary: string
  sections: GuideSection[]
}

export type GuideSignificance = 'core' | 'supporting' | 'low-signal'

export type GuideAttentionKind = 'tradeoff' | 'contract' | 'product' | 'risk' | 'accessibility'

export interface GuideAttention {
  kind: GuideAttentionKind
  note: string
}

export interface GuideSection {
  id: string
  title: string
  order: number
  significance: GuideSignificance
  explanation: string
  attention?: GuideAttention
  files: GuideFileRef[]
}

export interface GuideFileRef {
  path: string
  additions: number
  deletions: number
  hunks?: string
  missingFromTurn?: number
}

export type ReviewGuideDraft = Pick<ReviewGuide, 'title' | 'summary' | 'sections'>

export interface ReviewState {
  version: 1
  key: string
  drafts: ReviewDraftComment[]
  summary?: string
}

export type PrReviewDraftScope = Required<Pick<Extract<ReviewTarget, { kind: 'pr' }>,
  'host' | 'owner' | 'repo' | 'number' | 'headSha' | 'baseSha'>>

export interface ReviewDraftComment {
  id: string
  path: string
  startLine?: number
  line: number
  side: 'old' | 'new'
  body: string
  createdAt: number
}

export type ReviewProgressStep = 'preparing' | 'analyzing' | 'writing'

export interface ReviewProgressEvent {
  key: string
  step: ReviewProgressStep
}

export type ReviewGuideStatus = 'queued' | 'generating' | 'ready' | 'outdated' | 'failed' | 'cancelled'

export interface ReviewGuideStatusEvent {
  repoRoot: string
  key: string
  scope: ReviewGuideTarget['kind']
  target?: ReviewGuideTarget
  status: ReviewGuideStatus
  headSha: string
  baseSha?: string
  generationId?: string
  generatedAt?: string
  changeFingerprint?: string
  step?: ReviewProgressStep
  updatedAt: number
  error?: string
}

export type PrGuideStatus = ReviewGuideStatus

export interface PrGuideMetadataRequest {
  number: number
  headSha: string
}

export interface PrGuideStatusRequest {
  target: Extract<ReviewTarget, { kind: 'pr' }>
}

export interface PrGuideMetadata {
  number: number
  headSha: string
  generatedAt: string | null
  current: boolean
}

export interface PrGuideStatusEvent {
  repoRoot: string
  number: number
  status: PrGuideStatus
  metadata?: PrGuideMetadata
}

export interface ReviewProgressStepDef {
  id: ReviewProgressStep
  label: string
}

export const REVIEW_PROGRESS_STEPS: ReviewProgressStepDef[] = [
  { id: 'preparing', label: 'Preparing diff' },
  { id: 'analyzing', label: 'Analyzing changes' },
  { id: 'writing', label: 'Writing review guide' },
]




export const REVIEW_LENS_MAX_HTML_CHARS = 500_000

export interface SavedLens {
  id: string
  name: string
  prompt: string
}

export interface ReviewLensSource {
  savedLensId?: string
  name: string
  prompt: string
}

export interface ReviewLensEdit {
  prompt: string
  at: string
}

export interface ReviewLens {
  version: 1
  key: string
  target: ReviewTarget
  headSha: string
  baseSha: string
  changeFingerprint: string
  generatedAt: string
  source: ReviewLensSource
  edits: ReviewLensEdit[]
  title: string
  html: string
}

export interface ReviewLensCodeAnchor {
  path: string
  line: number
}

export type ReviewLensPost =
  | { kind: 'draft-line'; draftId: string }
  | { kind: 'conversation'; commentId: string; url: string }

export interface ReviewLensComment {
  id: string
  pin: { x: number; y: number }
  label: string
  codeAnchor?: ReviewLensCodeAnchor
  quote?: string
  body: string
  createdAt: number
  resolvedAt?: number
  posted?: ReviewLensPost
}

export interface ReviewLensVersion {
  lens: ReviewLens
  comments: ReviewLensComment[]
}

export interface ReviewLensRecord {
  version: 1
  current: ReviewLensVersion
  previous?: ReviewLensVersion
  updatedAt: number
}

export interface ReviewLensJob {
  kind: 'generate' | 'edit'
  status: ReviewGuideStatus
  step?: ReviewProgressStep
  error?: string
  updatedAt: number
}

export interface ReviewLensAddress {
  repoRoot: string
  key: string
}

export interface ReviewLensSnapshot extends ReviewLensAddress {
  target: ReviewTarget
  current: ReviewLensVersion | null
  hasPrevious: boolean
  outdated: boolean
  job: ReviewLensJob | null
  revision: number
}

export interface ReviewLensChangedEvent extends ReviewLensAddress {
  target: ReviewTarget
  lensName?: string
  job: ReviewLensJob | null
  revision: number
}

export interface ReviewLensRunOptions {
  target: ReviewTarget
  agent?: AgentId
  model?: string | null
  reasoningEffort?: ReasoningEffort | null
}

export interface ReviewLensGenerateRequest extends ReviewLensRunOptions {
  source: ReviewLensSource
}

export interface ReviewLensEditRequest extends ReviewLensRunOptions {
  prompt: string
  commentIds: string[]
}

export type ReviewLensCommentChange =
  | { kind: 'add'; comment: Pick<ReviewLensComment, 'pin' | 'label' | 'codeAnchor' | 'quote' | 'body'> }
  | { kind: 'edit'; commentId: string; body: string }
  | { kind: 'resolve'; commentId: string; resolved: boolean }
  | { kind: 'delete'; commentId: string }
  | { kind: 'mark-drafted'; commentId: string; draftId: string | null }

export interface ReviewLensCommentsResult {
  comments: ReviewLensComment[]
  revision: number
}
