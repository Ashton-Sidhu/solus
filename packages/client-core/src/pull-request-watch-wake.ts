



export type PullRequestWatchNewsKind =
  | 'checks-failed'
  | 'checks-passed'
  | 'all-checks-passed'
  | 'no-checks'
  | 'remarks'
  | 'conflicting'
  | 'closed'
  | 'merged'

export interface PullRequestWatchNews {
  kind: PullRequestWatchNewsKind
  count: number | null
}

export interface PullRequestWatchWake {
  number: number
  url: string
  news: PullRequestWatchNews[]
  ended: boolean
  attention: boolean
}

const UPDATE_LINE = /^Update on pull request #(\d+) \((\S+)\), which Solus is watching for you/
const UNREADABLE_LINE = /^Solus stopped watching pull request #(\d+) \((\S+)\) because it could not read it/

const NEWS_LINES: ReadonlyArray<readonly [RegExp, PullRequestWatchNewsKind]> = [
  [/^- Checks failed:/, 'checks-failed'],
  [/^- Every check that gates the merge passed: /, 'checks-passed'],
  [/^- Every other check has now finished and passed too: /, 'all-checks-passed'],
  [/^- No checks have reported on this head after (\d+) minutes/, 'no-checks'],
  [/^- New comments and reviews:/, 'remarks'],
  [/^- The branch now conflicts with its base\./, 'conflicting'],
  [/^- The pull request merged\./, 'merged'],
  [/^- The pull request was closed without merging\./, 'closed'],
]

const ATTENTION_NEWS = new Set<PullRequestWatchNewsKind>(['checks-failed', 'conflicting', 'closed'])

export function pullRequestWatchWake(text: string): PullRequestWatchWake | null {
  const trimmed = text.trimStart()
  const firstLine = trimmed.slice(0, trimmed.indexOf('\n') === -1 ? undefined : trimmed.indexOf('\n'))
  const unreadable = UNREADABLE_LINE.exec(firstLine)
  if (unreadable) {
    return { number: Number(unreadable[1]), url: unreadable[2]!, news: [], ended: true, attention: true }
  }
  const update = UPDATE_LINE.exec(firstLine)
  if (!update) return null
  const news: PullRequestWatchNews[] = []
  let listing: PullRequestWatchNews | null = null
  for (const line of trimmed.split('\n')) {
    const heading = NEWS_LINES.find(([pattern]) => pattern.test(line))
    if (heading) {
      const [pattern, kind] = heading
      const item = news.find((known) => known.kind === kind) ?? { kind, count: headingCount(kind, line, pattern) }
      if (!news.includes(item)) news.push(item)
      listing = kind === 'checks-failed' || kind === 'remarks' ? item : null
      continue
    }
    if (listing?.count != null && line.startsWith('  - ')) {
      const more = /^ {2}- and (\d+) more$/.exec(line)
      listing.count += more ? Number(more[1]) : 1
      continue
    }
    listing = null
  }
  const ended = /Solus stopped watching/.test(trimmed)
  return {
    number: Number(update[1]),
    url: update[2]!,
    news,
    ended,
    attention: news.some((item) => ATTENTION_NEWS.has(item.kind)),
  }
}

function headingCount(kind: PullRequestWatchNewsKind, line: string, pattern: RegExp): number | null {
  switch (kind) {
    case 'checks-failed':
    case 'remarks':
      return 0
    case 'no-checks':
      return Number(pattern.exec(line)![1])
    case 'checks-passed':
    case 'all-checks-passed':
      return namedCount(line.slice(line.indexOf(': ') + 2).replace(/\.$/, ''))
    default:
      return null
  }
}

function namedCount(list: string): number {
  const more = /, and (\d+) more$/.exec(list)
  const names = more ? list.slice(0, more.index) : list
  let count = names.trim() ? 1 : 0
  let depth = 0
  for (let index = 0; index < names.length; index++) {
    const char = names[index]
    if (char === '(') depth++
    else if (char === ')') depth = Math.max(0, depth - 1)
    else if (char === ',' && depth === 0 && names[index + 1] === ' ') count++
  }
  return count + (more ? Number(more[1]) : 0)
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function newsWords(item: PullRequestWatchNews): string {
  const count = item.count || null
  switch (item.kind) {
    case 'checks-failed':
      return count ? `${plural(count, 'check', 'checks')} failed` : 'checks failed'
    case 'checks-passed':
      return count ? `${plural(count, 'required check', 'required checks')} passed` : 'required checks passed'
    case 'all-checks-passed':
      return count ? `${plural(count, 'other check', 'other checks')} passed` : 'other checks passed'
    case 'no-checks':
      return `no checks after ${plural(item.count ?? 0, 'minute', 'minutes')}`
    case 'remarks':
      return count ? plural(count, 'new comment', 'new comments') : 'new comments'
    case 'conflicting':
      return 'merge conflict'
    case 'closed':
      return 'closed'
    case 'merged':
      return 'merged'
  }
}

function endWords(wake: PullRequestWatchWake): string {
  return wake.news.length === 0 ? 'could not be read, stopped watching' : 'stopped watching'
}

export function pullRequestWatchWakeSummary(wake: PullRequestWatchWake): string {
  const words = wake.news.map(newsWords)
  if (wake.ended) words.push(endWords(wake))
  return words.join(', ')
}

export type PullRequestWatchMarkTone = 'failing' | 'passing' | 'pending' | 'review' | 'quiet'

export interface PullRequestWatchMark {
  kind: PullRequestWatchNewsKind | 'stopped'
  figure: string
  tone: PullRequestWatchMarkTone
}

const MARK_TONE = {
  'checks-failed': 'failing',
  'checks-passed': 'passing',
  'all-checks-passed': 'passing',
  'no-checks': 'pending',
  remarks: 'review',
  conflicting: 'failing',
  closed: 'failing',
  merged: 'passing',
} satisfies { [Kind in PullRequestWatchNewsKind]: PullRequestWatchMarkTone }

export function pullRequestWatchWakeMarks(wake: PullRequestWatchWake): PullRequestWatchMark[] {
  const marks: PullRequestWatchMark[] = wake.news.map((item) => ({
    kind: item.kind,
    figure: item.kind === 'no-checks' ? `${item.count ?? 0}m` : item.count ? String(item.count) : '',
    tone: MARK_TONE[item.kind],
  }))
  if (wake.ended) marks.push({ kind: 'stopped', figure: '', tone: 'quiet' })
  return marks
}
