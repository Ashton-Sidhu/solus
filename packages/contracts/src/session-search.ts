import { searchText, searchTokenMatches, searchTokens, type SearchQuery } from './search-query'

export interface SessionLinkReason { field: 'issue' | 'linkedPullRequest'; text: string }

export function isSessionLinkReason(reason?: SessionSearchReason): reason is SessionLinkReason {
  return reason?.field === 'issue' || reason?.field === 'linkedPullRequest'
}

export interface SessionSearchReason { field: 'id' | 'title' | 'branch' | 'pullRequest' | SessionLinkReason['field'] | 'messages'; text: string }
export interface SessionSearchTarget {
  sourceSessionId: string
  messageId: string | null
  role: string
  timestamp: number
  text: string
}

export function searchableMessageText(message: { role?: string; content?: string; toolName?: string; parentToolUseId?: string } | null): string {
  return message && (message.role === 'user' || message.role === 'assistant') && !message.toolName && !message.parentToolUseId
    ? searchText(message.content ?? '') : ''
}

export interface SessionSearchSubject { id?: string; title: string | null; branch?: string | null; pullRequest?: string | null }
export interface SessionNameScore { score: number; reason: SessionSearchReason; typo: boolean }

const WORKTREE_BRANCH_PREFIX = /^solus\/(?=\S)/

function searchableBranch(branch: SessionSearchSubject['branch'], query: SearchQuery): string | undefined {
  if (!branch) return undefined
  if (query.exactPhrase && query.text.trim().slice(1, -1).trim().toLowerCase() === branch.toLowerCase()) return branch
  return branch.replace(WORKTREE_BRANCH_PREFIX, '')
}

export function sessionNameScore(subject: SessionSearchSubject, query: SearchQuery, typos = false): SessionNameScore | null {
  if (!typos && subject.id && subject.id.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === query.words.join('')) return { score: 700, reason: { field: 'id', text: subject.id }, typo: false }
  let best: SessionNameScore | null = null
  const branch = searchableBranch(subject.branch, query)
  for (const [field, text] of [['title', subject.title], ['branch', branch], ['pullRequest', subject.pullRequest]] as const) {
    if (!text) continue
    const fieldQuery = field === 'pullRequest' ? query.pullRequest ?? query : query
    const names = query.exactPhrase && field === 'pullRequest' ? text.split('\n') : [text]
    for (const name of names) {
      const match = fieldQuery.matchName(name, typos)
      if (!match) continue
      const score = match.typo ? 50 + match.score : (field === 'title' ? 400 : 300) + match.score
      if (!best || score > best.score) best = { score, reason: { field, text: name }, typo: match.typo }
    }
  }
  return best
}

export function sessionEvidenceScore(counts: readonly number[], together: boolean, phrase: boolean): number {
  const frequency = counts.reduce((sum, count) => sum + count / (count + 1.2), 0) / Math.max(1, counts.length)
  return (phrase ? 250 : together ? 200 : 100) + frequency * 10
}

export function searchActivityScore(timestamp: number, now: number): number {
  return 2 * 0.5 ** (Math.max(0, now - timestamp) / (14 * 86_400_000))
}

export function searchUseScore(lastActivity: number, now: number, viewedAt = 0): number {
  return 3 * searchActivityScore(Math.max(lastActivity, viewedAt), now)
}

export interface SessionCandidate {
  sessionId: string
  title: string | null
  branch: string | null
  pullRequest?: string
  exactLink?: SessionLinkReason
  lastActivity: number
  viewedAt?: number
}

export interface SessionMessageEvidence<C> {
  counts(candidate: C): readonly number[]
  together(candidate: C): boolean
  phrase(candidate: C): boolean
  user(candidate: C): boolean
}

export interface RankedSession<C> { candidate: C; score: number; name: SessionNameScore | null }

function holdsRequiredWords(candidate: SessionCandidate, query: SearchQuery, counts: readonly number[]): boolean {
  const name = [candidate.title, candidate.branch, candidate.pullRequest].filter(Boolean).join('\n')
  const tokens = name ? searchTokens(name) : []
  return query.required.every((word, index) => counts[index] || tokens.some(token => searchTokenMatches(token.text, word)))
}

export function rankSessions<C extends SessionCandidate>(
  query: SearchQuery,
  candidates: readonly C[],
  evidence: SessionMessageEvidence<C> | null,
  now: number,
): RankedSession<C>[] {
  if (query.isEmpty) return []
  const subject = (candidate: C): SessionSearchSubject => ({ id: candidate.sessionId, title: candidate.title, branch: candidate.branch, pullRequest: candidate.pullRequest })
  const bySession = new Map<string, RankedSession<C>>()
  const keep = (ranked: RankedSession<C>) => {
    const held = bySession.get(ranked.candidate.sessionId)
    if (!held || ranked.score > held.score) bySession.set(ranked.candidate.sessionId, ranked)
  }
  for (const candidate of candidates) {
    const name = candidate.exactLink ? { score: 800, reason: candidate.exactLink, typo: false } : sessionNameScore(subject(candidate), query)
    if (name) { keep({ candidate, score: name.score, name }); continue }
    if (query.exactPhrase && !evidence?.phrase(candidate)) continue
    const counts = evidence?.counts(candidate) ?? query.required.map(() => 0)
    if (!query.exactPhrase && !holdsRequiredWords(candidate, query, counts)) continue
    const score = sessionEvidenceScore(counts, !!evidence?.together(candidate), !!evidence?.phrase(candidate))
      + searchUseScore(candidate.lastActivity, now, candidate.viewedAt)
      + (evidence?.user(candidate) ? 18 : 0)
    keep({ candidate, score, name: null })
  }
  if (!query.exactPhrase && bySession.size === 0) for (const candidate of candidates) {
    const name = sessionNameScore(subject(candidate), query, true)
    if (name) keep({ candidate, score: name.score, name })
  }
  return [...bySession.values()].sort((a, b) => b.score - a.score
    || b.candidate.lastActivity - a.candidate.lastActivity
    || a.candidate.sessionId.localeCompare(b.candidate.sessionId))
}

export function searchTargetMatches(target: SessionSearchTarget, message: { messageId?: string; id?: string; role: string; content: string; timestamp?: number; sourceSessionId?: string }): boolean {
  if (message.sourceSessionId && message.sourceSessionId !== target.sourceSessionId) return false
  if (target.messageId && (message.messageId === target.messageId || message.id === target.messageId)) {
    return true
  }
  return message.role === target.role && message.content.startsWith(target.text) && (message.timestamp === undefined || Math.abs(message.timestamp - target.timestamp) < 1000)
}
