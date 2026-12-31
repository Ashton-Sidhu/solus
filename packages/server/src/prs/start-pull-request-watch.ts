import { ANY_ORGANIZATION } from '../admission/principal'
import { readPullRequestWatches, renewPullRequestWatch, startPullRequestWatch } from '../data/sessions/pull-request-watches'
import { readSessionPullRequests } from '../data/sessions/session-pull-requests'
import { settledSessionIds } from '../data/sessions/session-lifecycle'
import { initialWatchState } from './pr-watch-rules'
import { currentPersonKey } from '../connection-credentials/acting-scope'

export type WatchStartOutcome = 'started' | 'already-watching' | 'not-linked' | 'session-settled' | 'merged' | 'closed' | 'missing'

export async function startSessionPullRequestWatch(sessionId: string, repository: string, number: number): Promise<WatchStartOutcome> {
  repository = repository.toLowerCase()
  if ((await settledSessionIds([sessionId])).has(sessionId)) return 'session-settled'
  const watched = (await readPullRequestWatches([sessionId])).find((watch) => watch.repository === repository && watch.number === number)
  if (watched) {
    await renewPullRequestWatch(watched)
    return 'already-watching'
  }
  const link = ((await readSessionPullRequests(ANY_ORGANIZATION, [sessionId]))[sessionId] ?? [])
    .find((candidate) => candidate.repository === repository && candidate.number === number)
  if (!link) return 'not-linked'
  if (link.missing) return 'missing'
  if (link.snapshot?.state === 'merged' || link.snapshot?.state === 'closed') return link.snapshot.state
  await startPullRequestWatch(sessionId, repository, number, initialWatchState(Date.now()), currentPersonKey())
  return 'started'
}
