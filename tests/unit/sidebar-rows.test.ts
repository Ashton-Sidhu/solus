import { describe, expect, it } from 'bun:test'
import type { PullRequest } from '@solus/contracts/providers'
import { formatElapsed } from '@solus/client-core/elapsed-time'
import { pullRequestFixture } from './__fixtures__/pull-request'
import type { Issue } from '@solus/contracts/task-types'
import type { ListProjectOption } from '@solus/workspace-ui/components/ui/list-page/list-page'
import {
  completedRowsWithinRetention,
} from '@solus/workspace-ui/lib/completed-row-retention'
import {
  buildProjectSummaries,
  formatCompletedAge,
  formatWakeIn,
  filterSidebarSessions,
  hasStatusMark,
  shouldEmphasizeTitle,
  shouldLeadTitle,
  prChipFor,
  prChipForBranches,
  prChipForChoices,
  dedupePrChoices,
  reconcileSidebarSessions,
  resolveSidebarRowMark,
  resolveSidebarSessionLifecycle,
  shouldRecedeRow,
  showsUnreadIndicator,
  isCompletedTaskSession,
  sessionRowLifecycle,
  projectFilterChoices,
  resolveProjectFilter,
  sortSidebarSessions,
  isInWorkingSection,
  isWorkingStatus,
  sortRowsByReturn,
  sessionRowBranchName,
  tabRowBranchName,
  sidebarStatusFor,
  type SidebarSession,
  type SidebarStatus,
} from '@solus/workspace-ui/components/session/lib/sidebar-rows'
import { worktreeDisplayName } from '@solus/workspace-ui/lib/git-context'

describe('sidebar task search', () => {
  const task = (title: string, projectLabel: string): SidebarSession => ({
    id: title,
    key: title,
    title,
    projectKey: projectLabel,
    projectLabel,
    branchName: null,
    serverId: null,
    status: 'idle',
    attention: null,
    unread: false,
    createdAt: 0,
    runStartedAt: 0,
    lifecycle: 'active',
    completedAt: 0,
    snoozedUntil: 0,
    snoozeNote: null,
    lastReadAt: 0,
    woke: false,
    tabIds: [],
  })
  const tasks = [task('Fix sync status', 'Solus'), task('Update docs', 'Website')]

  it('matches task and project names without changing row order', () => {
    // WHY: a multi-project sidebar needs title search and project context, but
    // filtering must not move the rows the user has learned.
    expect(filterSidebarSessions(tasks, 'SYNC')).toEqual([tasks[0]])
    expect(filterSidebarSessions(tasks, 'website')).toEqual([tasks[1]])
  })

  it('keeps the original task array when the query is blank', () => {
    // WHY: idle search must not invalidate every mounted task row.
    expect(filterSidebarSessions(tasks, '   ')).toBe(tasks)
  })
})


describe('completed task age', () => {
  const now = Date.parse('2026-08-11T12:00:00Z')

  it('keeps the completed shelf age compact from minutes through days', () => {
    // WHY: completed rows have one narrow trailing column and must not grow
    // into prose or switch to an unrelated calendar-date representation.
    expect(formatCompletedAge(now - 57 * 60_000, now)).toBe('57m')
    expect(formatCompletedAge(now - 6 * 3_600_000, now)).toBe('6h')
    expect(formatCompletedAge(now - 38 * 86_400_000, now)).toBe('38d')
  })

  it('removes completed sidebar tasks when their retention period ends', () => {
    // WHY: completion history is useful briefly, but old rows must leave the
    // session sidebar without deleting or reopening their durable tasks.
    const recent = { completedAt: now - 2 * 86_400_000 + 1 } as SidebarSession
    const expired = { completedAt: now - 2 * 86_400_000 } as SidebarSession
    const unknown = { completedAt: 0 } as SidebarSession

    expect(completedRowsWithinRetention([recent, expired, unknown], 2, now)).toEqual([
      recent,
      unknown,
    ])
  })
})

describe('sidebar lifecycle resolution', () => {
  const now = 10 * 24 * 60 * 60 * 1000
  it('keeps work that is not finished active', () => {
    expect(resolveSidebarSessionLifecycle({ isCompleted: false, now }).lifecycle).toBe('active')
  })

  it('puts done rows in Completed ahead of a stale snooze', () => {
    expect(resolveSidebarSessionLifecycle({
      isCompleted: true,
      completedAt: now - 1,
      snoozedUntil: now + 1,
      now,
    })).toMatchObject({ lifecycle: 'completed', completedAt: now - 1 })
  })

  it('dates a finished row from its last change when no completion time was recorded', () => {
    // WHY: a row finished before its completion time was recorded has none at
    // all. Without a fallback the row reports no age and sorts under every
    // dated row on the shelf.
    expect(resolveSidebarSessionLifecycle({
      isCompleted: true,
      updatedAt: now - 3,
      now,
    })).toMatchObject({ lifecycle: 'completed', completedAt: now - 3 })
  })

  it('prefers the recorded completion time over the last change', () => {
    expect(resolveSidebarSessionLifecycle({
      isCompleted: true,
      completedAt: now - 7,
      updatedAt: now - 1,
      now,
    }).completedAt).toBe(now - 7)
  })

  it('returns an expired snooze with a woke marker until it is read', () => {
    expect(resolveSidebarSessionLifecycle({
      isCompleted: false,
      snoozedUntil: now - 1,
      lastReadAt: 0,
      now,
    })).toMatchObject({ lifecycle: 'active', woke: true })
  })

  it('keeps a snoozed row on its shelf while its agent is still working', () => {
    // WHY: a snooze defers the row, not the run. Quiet progress is exactly what
    // the user asked not to see, so a turn in flight must not drag it back.
    expect(resolveSidebarSessionLifecycle({
      isCompleted: false,
      snoozedUntil: now + 1,
      attention: 'running',
      now,
    })).toMatchObject({ lifecycle: 'snoozed', snoozedUntil: now + 1 })
  })

  it('returns a snoozed row whose run stopped to ask for something', () => {
    // WHY: a blocked run is the strongest call for a person there is, and it
    // would otherwise sit unseen behind the shelf until the wake time. The
    // snooze survives, so answering leaves the wake time in force.
    for (const attention of ['awaiting', 'awaiting_plan', 'error'] as const) {
      expect(resolveSidebarSessionLifecycle({
        isCompleted: false,
        snoozedUntil: now + 1,
        attention,
        now,
      })).toMatchObject({ lifecycle: 'active', snoozedUntil: now + 1 })
    }
  })
})

function task(
  key: string,
  status: SidebarStatus,
  overrides: Partial<SidebarSession> = {},
): SidebarSession {
  return {
    id: key,
    key,
    title: key,
    projectKey: '/repos/solus',
    projectLabel: 'solus',
    // A row's project is its path here unless a test names a repository.
    groupKey: overrides.projectKey ?? '/repos/solus',
    branchName: key,
    status,
    attention: null,
    unread: false,
    createdAt: 0,
    runStartedAt: 0,
    lifecycle: 'active',
    tabIds: [key],
    ...overrides,
  }
}

describe('sessionRowLifecycle', () => {
  const NOW = 10_000

  it('shelves a session by the state its host holds', () => {
    // WHY: the Completed and Snoozed shelves hold sessions, and the host says
    // which. A state kept per client would put one session on a shelf on the
    // desktop and in the list on the phone.
    expect(sessionRowLifecycle(null, null, NOW).lifecycle).toBe('active')
    expect(sessionRowLifecycle({ settledAt: 4_000, snoozedUntil: null }, null, NOW))
      .toMatchObject({ lifecycle: 'completed', completedAt: 4_000 })
    expect(sessionRowLifecycle({ settledAt: null, snoozedUntil: NOW + 1 }, null, NOW).lifecycle).toBe('snoozed')
  })

  it('brings a session back when its snooze ends, marked as woken', () => {
    expect(sessionRowLifecycle({ settledAt: null, snoozedUntil: NOW - 1 }, null, NOW))
      .toMatchObject({ lifecycle: 'active', woke: true })
  })

  it('lets a question outrank a snooze, and keeps a settled session settled', () => {
    expect(sessionRowLifecycle({ settledAt: null, snoozedUntil: NOW + 1 }, 'awaiting', NOW).lifecycle).toBe('active')
    expect(sessionRowLifecycle({ settledAt: 4_000, snoozedUntil: NOW + 1 }, null, NOW).lifecycle).toBe('completed')
  })
})

function pr(overrides: Partial<PullRequest> = {}): PullRequest {
  return pullRequestFixture(412, {
    title: 'Run host selection',
    headSha: 'abc',
    author: 'ashton',
    createdAt: '',
    updatedAt: '',
    headRef: 'run-host-selection',
    ...overrides,
  })
}

describe('reconcileSidebarSessions', () => {
  it('updates the sidebar when an automation is renamed and finds it by its new name', () => {
    const before = task('first', 'idle', { automationId: 'nightly', automationName: 'Nightly sync' })
    const [after] = reconcileSidebarSessions(new Map([[before.id, before]]), [
      { ...before, automationName: 'Daily sync' },
    ])
    expect(filterSidebarSessions([after], 'Daily sync')).toEqual([after])
    expect(filterSidebarSessions([after], 'Nightly sync')).toEqual([])
  })

  it('keeps unrelated row models stable when one task clears its unread state', () => {
    const first = task('first', 'idle', { unread: true })
    const second = task('second', 'running')
    const previousById = new Map([
      [first.id, first],
      [second.id, second],
    ])

    const reconciled = reconcileSidebarSessions(previousById, [
      task('first', 'idle', { unread: false }),
      task('second', 'running'),
    ])

    expect(reconciled[0]).not.toBe(first)
    expect(reconciled[1]).toBe(second)
  })

  it('replaces a row model when the task its chip names changes', () => {
    // WHY: the chip is the only place a session states its task. A row that
    // kept its old model would go on naming the task it left.
    const linked = task('first', 'idle', { linkedTask: { taskId: 't1', title: 'Stabilize sync' } })
    const previousById = new Map([[linked.id, linked]])

    const same = reconcileSidebarSessions(previousById, [
      task('first', 'idle', { linkedTask: { taskId: 't1', title: 'Stabilize sync' } }),
    ])
    expect(same[0]).toBe(linked)

    const renamed = reconcileSidebarSessions(previousById, [
      task('first', 'idle', { linkedTask: { taskId: 't1', title: 'Stabilize sync and retry' } }),
    ])
    expect(renamed[0]).not.toBe(linked)

    const unlinked = reconcileSidebarSessions(previousById, [task('first', 'idle')])
    expect(unlinked[0].linkedTask).toBeUndefined()
  })

  it('drops closed task models from the identity cache', () => {
    const first = task('first', 'idle')
    const second = task('second', 'idle')
    const previousById = new Map([
      [first.id, first],
      [second.id, second],
    ])

    reconcileSidebarSessions(previousById, [task('second', 'idle')])

    expect([...previousById.keys()]).toEqual(['second'])
  })
})

const noActivity = () => 0

describe('sortSidebarSessions', () => {
  it('puts a question above a running task from another project', () => {
    // The whole point of flat mode: the sort is on state, not on project. If
    // project won, the row that stopped and asked would sit below busywork.
    const sorted = sortSidebarSessions([
      task('running-elsewhere', 'running', {
        projectKey: '/repos/model-routing',
        projectLabel: 'model-routing',
      }),
      task('asking', 'question'),
    ], (row) => (row.key === 'running-elsewhere' ? 900 : 100))
    expect(sorted.map((t) => t.key)).toEqual(['asking', 'running-elsewhere'])
  })

  it('ranks the full state order: question, error, plan, limit, running, idle, done', () => {
    const sorted = sortSidebarSessions([
      task('g', 'done'),
      task('f', 'idle'),
      task('e', 'running'),
      task('d', 'limit'),
      task('c', 'plan'),
      task('b', 'error'),
      task('a', 'question'),
    ], noActivity)
    expect(sorted.map((t) => t.key)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  })

  it('breaks ties on most recent activity', () => {
    const activity = new Map([['older', 10], ['newer', 20]])
    const sorted = sortSidebarSessions(
      [task('older', 'idle'), task('newer', 'idle')],
      (row) => activity.get(row.key) ?? 0,
    )
    expect(sorted.map((t) => t.key)).toEqual(['newer', 'older'])
  })

  it('leaves the caller a copy, so ranking never reorders the list itself', () => {
    // The sidebar renders the array it was given, in the order tasks arrived —
    // a picker asking for a ranking must not be able to shuffle the column.
    const tasks = [task('a', 'idle'), task('b', 'question')]
    sortSidebarSessions(tasks, noActivity)
    expect(tasks.map((t) => t.key)).toEqual(['a', 'b'])
  })
})

/** Project rows named by the last segment of their key, as the shared row builder would name them. */
function optionsFor(keys: string[]): ListProjectOption[] {
  return keys.map((key) => ({ key, projectKey: key, serverId: '', label: key.split('/').at(-1)!, available: true }))
}

describe('buildProjectSummaries', () => {
  it('counts every project and names what each one wants, in the list\u2019s own words', () => {
    const [solus, routing] = buildProjectSummaries([
      task('a', 'idle'),
      task('b', 'question'),
      task('c', 'error', {
        projectKey: '/repos/model-routing',
        projectLabel: 'model-routing',
      }),
    ], noActivity, optionsFor)
    expect(solus).toMatchObject({ project: { label: 'solus' }, count: 2, waiting: 1, failed: 0 })
    expect(routing).toMatchObject({ project: { label: 'model-routing' }, count: 1, waiting: 0, failed: 1 })
  })

  it('leads each project with its most urgent task, so picking one lands on the decision', () => {
    // The picker exists to move you somewhere useful. Landing on whatever task
    // happens to be first in tab order would make it a navigation dead end.
    const [summary] = buildProjectSummaries([task('idle', 'idle'), task('asks', 'question')], noActivity, optionsFor)
    expect(summary.leadTaskKey).toBe('asks')
  })

  it('lists every checkout of one project once, the way the column filters', () => {
    // The menu grouped by folder, so one repository checked out at two paths
    // was two rows, while the filter beside it showed one.
    const summaries = buildProjectSummaries([
      task('a', 'idle', { projectKey: '/Users/me/web', groupKey: 'github.com/acme/web' }),
      task('b', 'idle', { projectKey: '/home/me/web', groupKey: 'github.com/acme/web' }),
    ], noActivity, optionsFor)
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({ project: { key: 'github.com/acme/web' }, count: 2 })
  })
})

describe('resolveProjectFilter', () => {
  it('keeps a newly added project selected before it has a session', () => {
    expect(resolveProjectFilter('/repos/new', [], ['/repos/new'])).toBe('/repos/new')
    expect(projectFilterChoices([], optionsFor, ['/repos/new'])).toMatchObject([{ key: '/repos/new', count: 0 }])
  })
  it('drops a scope whose project has left the column', () => {
    // A saved filter outlives the project it names. Holding it would leave the
    // column empty and scoped to something no longer in the menu.
    expect(resolveProjectFilter('/repos/gone', [task('a', 'idle')])).toBeNull()
  })

  it('holds a scope whose project has only snoozed or completed work', () => {
    // That list is legitimately empty, and saying so is what the empty line is
    // for. Clearing the scope here would hide the answer the user asked for.
    const shelved = task('a', 'idle', { lifecycle: 'completed' })
    expect(resolveProjectFilter('/repos/solus', [shelved])).toBe('/repos/solus')
  })
})

describe('projectFilterChoices', () => {
  it('offers every open project in the order the column already lists them', () => {
    // Picking a scope must never reorder what you were reading, so the menu
    // follows the list rather than sorting itself.
    const choices = projectFilterChoices([
      task('a', 'idle', {
        projectKey: '/repos/model-routing',
        projectLabel: 'model-routing',
        lifecycle: 'active',
      }),
      task('b', 'idle', { lifecycle: 'active' }),
      task('c', 'idle', {
        projectKey: '/repos/model-routing',
        projectLabel: 'model-routing',
        lifecycle: 'active',
      }),
    ], optionsFor)
    expect(choices.map((choice) => choice.label)).toEqual(['model-routing', 'solus'])
    expect(choices.map((choice) => choice.count)).toEqual([2, 1])
  })

  it('counts only what the list will show, so the figure and the list agree', () => {
    // Snoozed and completed work lives on its own shelf below the list, so
    // counting it here would promise rows the filter does not produce.
    const choices = projectFilterChoices([
      task('a', 'idle', { lifecycle: 'active' }),
      task('b', 'idle', { lifecycle: 'snoozed' }),
      task('c', 'idle', { lifecycle: 'completed' }),
    ], optionsFor)
    expect(choices).toHaveLength(1)
    expect(choices[0].count).toBe(1)
  })
})

describe('hasStatusMark', () => {
  it('lets only the states that want a person, and background, outrank unread output', () => {
    // Work in flight is not an alert: a running or starting turn shows its
    // dots only when nothing is unread, and idle reports nothing at all.
    expect(hasStatusMark('question')).toBe(true)
    expect(hasStatusMark('approval')).toBe(true)
    expect(hasStatusMark('error')).toBe(true)
    expect(hasStatusMark('starting')).toBe(false)
    expect(hasStatusMark('running')).toBe(false)
    expect(hasStatusMark('idle')).toBe(false)
  })
})

describe('showsUnreadIndicator', () => {
  it('shows completed unread session output independently of task lifecycle', () => {
    // WHY: a session can finish while its durable task remains in progress. The
    // only visible row for a task with one session must still report that output.
    expect(showsUnreadIndicator('idle', true)).toBe(true)
    expect(showsUnreadIndicator('running', true)).toBe(true)
    expect(showsUnreadIndicator('done', true)).toBe(true)
    expect(showsUnreadIndicator('idle', false)).toBe(false)
  })

  it('does not hide an active state that is explicitly waiting on the user', () => {
    expect(showsUnreadIndicator('question', true)).toBe(false)
    expect(showsUnreadIndicator('error', true)).toBe(false)
  })
})

describe('prChipFor', () => {
  it('matches a task to its PR on the head ref', () => {
    expect(prChipFor('run-host-selection', [pr()])).toEqual({
      number: 412,
      count: 1,
      state: 'open',
    })
  })

  it('renders nothing rather than a guess when no PR matches', () => {
    // The chip states standing information. An empty slot is honest; a chip
    // for someone else's branch is not.
    expect(prChipFor('run-host-selection', [])).toBeNull()
    expect(prChipFor('some-other-branch', [pr()])).toBeNull()
    expect(prChipFor(null, [pr()])).toBeNull()
  })

  it('reports merged, draft and approval-requested ahead of plain open', () => {
    expect(prChipFor('run-host-selection', [pr({ state: 'merged' })])?.state).toBe('merged')
    expect(prChipFor('run-host-selection', [pr({ draft: true })])?.state).toBe('draft')
    expect(prChipFor('run-host-selection', [pr({ needsMyReview: true })])?.state).toBe(
      'approvalRequested',
    )
  })
})

describe('prChipForBranches', () => {
  it('renders nothing until the exact linked PR resolves', () => {
    // WHY: a durable number provides navigation identity, not lifecycle state.
    // A chip appears only when its exact provider lookup returns the PR.
    expect(prChipForBranches([null, 'main'], [], 43)).toBeNull()
  })

  it('settles a linked PR when the provider reports it merged', () => {
    // WHY: a durable link starts as an open fallback, but provider state must
    // replace that fallback after a merge without requiring the PR page.
    expect(prChipForBranches(
      [null, 'main'],
      [pr({ number: 43, state: 'merged' })],
      43,
    )).toEqual({ number: 43, count: 1, state: 'merged' })
  })

  it('does not substitute a different branch match for the linked PR', () => {
    expect(prChipForBranches(
      ['solus/other-work'],
      [pr({ number: 44, headRef: 'solus/other-work' })],
      43,
    )).toBeNull()
  })

  it('matches a remote session worktree from attempt branches', () => {
    // WHY: a dispatched task is prepared on the task host before its execution
    // host resolves the worktree branch. Session attempts are authoritative
    // for branches and must still expose the GitHub PR in the sidebar.
    expect(prChipForBranches(
      ['solus/remote-worktree', 'main'],
      [pr({ number: 43, headRef: 'solus/remote-worktree' })],
    )).toEqual({ number: 43, count: 1, state: 'open' })
  })
})

describe('prChipForChoices', () => {
  const choice = (number: number, state: 'draft' | 'open' | 'approvalRequested' | 'closed' | 'merged') => ({
    number,
    targetScope: '/repo',
    title: `#${number}`,
    url: `https://github.com/acme/app/pull/${number}`,
    pullRequest: pr({
      number,
      state: state === 'merged' || state === 'closed' ? state : 'open',
      draft: state === 'draft',
      needsMyReview: state === 'approvalRequested',
    }),
  })

  it('counts every linked PR and gives review attention priority', () => {
    // WHY: the number names the pull request that gave the chip its colour.
    // Naming the first link instead showed a merged #43 in review purple.
    expect(prChipForChoices([
      choice(43, 'merged'),
      choice(44, 'approvalRequested'),
      choice(45, 'open'),
    ])).toEqual({ number: 44, count: 3, state: 'approvalRequested' })
  })

  it('still draws a pull request this client holds no record for', () => {
    // WHY: the record comes from the code host, and the link comes from our own
    // database. A host that is unreachable or unauthenticated must not empty the
    // column of pull requests the user can see are there — it may only leave
    // their state unknown, which stays neutral.
    expect(prChipForChoices([{
      number: 65,
      targetScope: '/repo',
      title: '#65',
      url: null,
      pullRequest: null,
    }])).toEqual({ number: 65, count: 1, state: 'unknown' })
  })

  it('leads with a pull request a failing required check holds back', () => {
    // WHY: the chip must turn red when a pull request cannot merge, even when
    // another pull request in the set asks for your review.
    expect(prChipForChoices([
      choice(44, 'approvalRequested'),
      { ...choice(45, 'open'), requiredChecksFail: true },
    ])).toEqual({ number: 45, count: 2, state: 'checksFailing' })
    // A draft or a settled pull request is not waiting to merge.
    expect(prChipForChoices([{ ...choice(46, 'draft'), requiredChecksFail: true }])?.state).toBe('draft')
    expect(prChipForChoices([{ ...choice(47, 'merged'), requiredChecksFail: true }])?.state).toBe('merged')
  })

  it('keeps an incomplete merged set unknown', () => {
    expect(prChipForChoices([
      { number: 65, targetScope: '/repo', title: '#65', url: null, pullRequest: null },
      choice(66, 'merged'),
    ])?.state).toBe('unknown')
  })
})

describe('dedupePrChoices', () => {
  const linked = (number: number, url: string | null) => ({
    number,
    targetScope: '/repo',
    title: `linked #${number}`,
    url,
    pullRequest: null,
  })
  const observed = (number: number, url: string) => ({
    number,
    targetScope: '/repo',
    title: `observed #${number}`,
    url,
    pullRequest: pr({ number }),
  })

  it('names one pull request once when a link and a branch both point at it', () => {
    // WHY: the two sources overlap by design — a link is durable and a branch
    // observation is live — so the union has to collapse them or the row counts
    // one pull request twice.
    const choices = dedupePrChoices([
      linked(43, 'https://github.com/acme/app/pull/43'),
      observed(43, 'https://github.com/acme/app/pull/43'),
    ])
    expect(choices).toHaveLength(1)
    // The link was mentioned first, so its title stands; the observation still
    // contributes the live record the link had none of.
    expect(choices[0].title).toBe('linked #43')
    expect(choices[0].pullRequest?.number).toBe(43)
  })

  it('keeps one number in two repositories apart', () => {
    expect(dedupePrChoices([
      linked(43, 'https://github.com/acme/app/pull/43'),
      { ...linked(43, 'https://github.com/acme/other/pull/43'), targetScope: '/other' },
    ])).toHaveLength(2)
  })

  it('falls back to the owning project when no URL says which repository', () => {
    expect(dedupePrChoices([linked(43, null), linked(43, null)])).toHaveLength(1)
    expect(dedupePrChoices([
      linked(43, null),
      { ...linked(43, null), targetScope: '/other' },
    ])).toHaveLength(2)
  })

  it('takes a URL from whichever mention had one', () => {
    const [choice] = dedupePrChoices([linked(43, null), linked(43, null)])
    expect(choice.url).toBeNull()
    const [merged] = dedupePrChoices([
      linked(43, null),
      { ...linked(43, 'https://github.com/acme/app/pull/43'), targetScope: '/repo' },
    ])
    expect(merged.url).toBe('https://github.com/acme/app/pull/43')
  })
})

describe('sidebarStatusFor', () => {
  it('spends no glyph on a finished-but-unread session', () => {
    // The spec has no "finished" state and forbids unread badges; the signal
    // survives as a bolder title instead.
    expect(sidebarStatusFor('unread')).toBe('idle')
    expect(sidebarStatusFor(null)).toBe('idle')
  })

  it('maps every attention state that wants a person', () => {
    expect(sidebarStatusFor('awaiting')).toBe('question')
    expect(sidebarStatusFor('approval')).toBe('approval')
    expect(sidebarStatusFor('awaiting_plan')).toBe('plan')
    expect(sidebarStatusFor('error')).toBe('error')
    expect(sidebarStatusFor('limited')).toBe('limit')
    expect(sidebarStatusFor('running')).toBe('running')
  })

  it('keeps a turn that connects apart from one that runs', () => {
    // Starting has its own mark (the S drawn backward) and no clock yet.
    expect(sidebarStatusFor('starting')).toBe('starting')
    expect(sidebarStatusFor('starting', true)).toBe('starting')
  })

  it('tells a background task apart from a running agent, without asking for the user', () => {
    // A turn that ended with a log tail still running used to read as running
    // forever. It has its own glyph, but it wants nothing from the user.
    expect(sidebarStatusFor('background')).toBe('background')
    expect(sidebarStatusFor('background', true)).toBe('background')
    expect(hasStatusMark('background')).toBe(true)
    expect(shouldEmphasizeTitle('background', false, false)).toBe(false)
  })

  it('lets the agent overrule a stale tick', () => {
    // Done is the user's verdict on a task at rest. The moment that task wants
    // something or starts working again, the check they ticked is out of date
    // and the sidebar has to report what is actually happening.
    expect(sidebarStatusFor(null, true)).toBe('done')
    expect(sidebarStatusFor('unread', true)).toBe('done')
    expect(sidebarStatusFor('running', true)).toBe('running')
    expect(sidebarStatusFor('awaiting', true)).toBe('question')
  })
})

describe('title emphasis', () => {
  it('leaves unread output to the margin instead of the title weight', () => {
    // Unread used to bold the title, which put it in the same channel as
    // selection and as the states that are actually blocked on a person — so a
    // heavier row meant three unrelated things and ranked none of them. The
    // margin dot carries unread now, and weight is back to one meaning per row.
    expect(hasStatusMark('idle')).toBe(false)
    expect(shouldEmphasizeTitle('idle', true, false)).toBe(false)
  })

  it('still lifts unread out of the mutedness, on ink rather than weight', () => {
    // The rule above holds for *weight*, but the column now mutes every row it
    // is not showing, and the margin dot was calibrated against titles that all
    // sat at full ink. Unread has to survive that falloff or the one state that
    // exists to be noticed becomes the easiest to miss.
    expect(shouldLeadTitle('idle', true, false)).toBe(true)
    expect(shouldLeadTitle('idle', false, false)).toBe(false)
  })

  it('does not re-lift an error the user has already read', () => {
    // Its glyph is durable status the margin keeps stating. Lifting the row
    // again after it was looked at leaves no way to clear the column.
    expect(shouldLeadTitle('error', false, false)).toBe(false)
    expect(shouldLeadTitle('error', true, false)).toBe(true)
  })

  it('stops emphasizing an error after the user reads it', () => {
    // WHY: the error glyph must remain as durable status, but bold text is the
    // call to inspect new activity. The selection spine locates the row while
    // it is open, so a read error does not need a second selection signal.
    expect(shouldEmphasizeTitle('error', true, false)).toBe(true)
    expect(shouldEmphasizeTitle('error', false, true)).toBe(false)
    expect(shouldEmphasizeTitle('error', false, false)).toBe(false)
  })

  it('still emphasizes selection and unresolved requests', () => {
    expect(shouldEmphasizeTitle('idle', false, true)).toBe(true)
    expect(shouldEmphasizeTitle('question', false, false)).toBe(true)
    expect(shouldEmphasizeTitle('plan', false, false)).toBe(true)
    expect(shouldEmphasizeTitle('limit', false, false)).toBe(true)
  })
})

describe('sessionRowBranchName', () => {
  it('states the lone session branch a durable row does not carry', () => {
    // A durable row has no branch of its own, and its one session has no row
    // of its own — so without this the worktree is nowhere in the column.
    expect(sessionRowBranchName(null, [{ branchName: 'solus/refine-sidebar' }]))
      .toBe('solus/refine-sidebar')
  })

  it('states no branch for a row with several sessions', () => {
    // Each session answers for itself; one branch on the row would claim to
    // speak for work sitting on another.
    expect(sessionRowBranchName(null, [
      { branchName: 'solus/one' },
      { branchName: 'solus/two' },
    ])).toBe(null)
  })

  it('keeps a loose row on its own branch when no session names one', () => {
    expect(sessionRowBranchName('main', [{ branchName: null }])).toBe('main')
    expect(sessionRowBranchName('main', [])).toBe('main')
  })
})

describe('worktreeDisplayName', () => {
  it('drops the namespace every Solus worktree shares, since it distinguishes none of them', () => {
    expect(worktreeDisplayName('solus/mcp-discovery-modes-a1b2c')).toBe('mcp-discovery-modes-a1b2c')
  })

  it('keeps a branch the user named, including one that merely contains the namespace', () => {
    expect(worktreeDisplayName('main')).toBe('main')
    expect(worktreeDisplayName('feature/solus/rework')).toBe('feature/solus/rework')
  })

  it('never renders an empty row: a bare namespace is left as it is', () => {
    expect(worktreeDisplayName('solus/')).toBe('solus/')
  })
})

describe('open sessions the picker offers', () => {
  const lookupOf = (byId: Record<string, Issue>) => ({
    taskForSession: (sessionId: string | null | undefined) =>
      (sessionId ? byId[sessionId] : null) ?? null,
  })
  const taskWith = (category: Issue['category']): Issue => ({ category } as Issue)

  it('drops a session whose task the user finished, matching the Completed shelf', () => {
    // WHY: the picker's "Open" section and the sidebar list the same work. A
    // done task leaves the sidebar list, so its mounted tab must stop counting
    // as an open session, or the picker reports sessions the sidebar denies.
    const lookup = lookupOf({ 'sess-1': taskWith('done') })
    expect(isCompletedTaskSession({ id: 'sess-1' }, lookup)).toBe(true)
  })

  it('keeps a snoozed or unfinished session, and one with no task at all', () => {
    // Snooze defers work rather than ending it, and a session that predates
    // task minting has nothing to be finished by.
    expect(isCompletedTaskSession(
      { id: 'sess-1' },
      lookupOf({ 'sess-1': taskWith('active') }),
    )).toBe(false)
    expect(isCompletedTaskSession(
      { id: 'sess-1' },
      lookupOf({}),
    )).toBe(false)
  })
})

describe('done rows', () => {
  it('spends no glyph, so the row falls back to standing information', () => {
    // Completed is the quietest row in the column: it has nothing to ask for.
    expect(hasStatusMark('done')).toBe(false)
  })
})


describe('formatElapsed', () => {
  it('spends seconds only while they are the whole answer', () => {
    // Past the first minute the row is answering "still going, roughly how
    // long", which the minute alone answers — and the four characters the
    // seconds cost come straight out of the title beside them.
    expect(formatElapsed(41_000)).toBe('41s')
    expect(formatElapsed(61_000)).toBe('1m')
    expect(formatElapsed(70_000)).toBe('1m')
    expect(formatElapsed(12 * 60_000 + 7_000)).toBe('12m')
  })

  it('holds its width as the hour readout ticks past a single digit', () => {
    // The hour form keeps its minutes, because 1h to 2h is an hour of silence.
    // It updates in the corner of the user's eye, so the string has to stay the
    // same length — a row that widens once a minute reads as movement.
    expect(formatElapsed(3_601_000)).toBe('1h 00m')
    expect(formatElapsed(3_660_000)).toBe('1h 01m')
    expect(formatElapsed(3_601_000)).toHaveLength(formatElapsed(4_200_000).length)
  })

  it('never reports a negative run for a clock that drifted backwards', () => {
    expect(formatElapsed(0)).toBe('0s')
    expect(formatElapsed(-5_000)).toBe('0s')
    expect(formatElapsed(Number.NaN)).toBe('0s')
  })

  it('is the one readout of a running row on desktop, web and mobile', () => {
    // The mobile thread list showed `1m 34s` where the sidebar showed `1m`
    // (pingdotgg/t3code#32893). Both now read this formatter, so the same run
    // reads the same on every client.
    expect(formatElapsed(59_000)).toBe('59s')
    expect(formatElapsed(60_000)).toBe('1m')
    expect(formatElapsed(94_000)).toBe('1m')
    expect(formatElapsed(3_660_000)).toBe('1h 01m')
  })
})

describe('formatWakeIn', () => {
  const now = Date.parse('2026-03-01T12:00:00Z')

  it('reports when a snoozed row comes back, as a duration', () => {
    // A sidebar that states every other time as an elapsed duration must not
    // state this one as a clock time: two scales in one column means neither
    // can be read at a glance.
    expect(formatWakeIn(now + 20 * 60_000, now)).toBe('20m')
    expect(formatWakeIn(now + 3 * 3_600_000, now)).toBe('3h')
    expect(formatWakeIn(now + 2 * 86_400_000, now)).toBe('2d')
  })

  it('never reads zero while the row is still hidden', () => {
    // Rounding down would let a row that is demonstrably still asleep claim it
    // has already woken.
    expect(formatWakeIn(now + 10_000, now)).toBe('1m')
    expect(formatWakeIn(now + 61 * 60_000, now)).toBe('2h')
  })

  it('says now once the wake time has passed', () => {
    expect(formatWakeIn(now, now)).toBe('now')
    expect(formatWakeIn(now - 60_000, now)).toBe('now')
  })
})

describe('resolveSidebarRowMark', () => {
  const base = {
    status: 'idle' as const,
    unread: false,
    woke: false,
    lifecycle: 'active' as const,
    runStartedAt: 0,
    manyRunning: false,
    completedAt: 0,
    snoozedUntil: 0,
    now: 1_000_000,
  }

  it('spends one mark even when every state is true at once', () => {
    // This is the whole rule. A row could once show a guide glyph, an alarm, a
    // wake time and a clock in the same right edge, so four marks competed for
    // one glance and the row answered no question quickly.
    const mark = resolveSidebarRowMark({
      ...base,
      status: 'question',
      unread: true,
      woke: true,
      runStartedAt: base.now - 5_000,
    })
    expect(mark).toEqual({ kind: 'glyph', status: 'question' })
  })

  it('ranks a request for a person above every report of progress', () => {
    expect(resolveSidebarRowMark({ ...base, status: 'error', unread: true }))
      .toEqual({ kind: 'glyph', status: 'error' })
    expect(resolveSidebarRowMark({ ...base, status: 'plan', runStartedAt: base.now - 1000 }))
      .toEqual({ kind: 'glyph', status: 'plan' })
  })

  it('ranks a lapsed snooze above unread output', () => {
    // The column promised to bring the row back. Output the user was never told
    // to expect can wait behind a promise the column made.
    expect(resolveSidebarRowMark({ ...base, woke: true, unread: true }))
      .toEqual({ kind: 'woke' })
  })

  it('ranks unread output above a run still in flight', () => {
    expect(
      resolveSidebarRowMark({
        ...base,
        status: 'running',
        unread: true,
        runStartedAt: base.now - 5_000,
      }),
    ).toEqual({ kind: 'glyph', status: 'finished' })
  })

  it('dates the turn beside its dot mark when there is exactly one to date', () => {
    expect(
      resolveSidebarRowMark({ ...base, status: 'running', runStartedAt: base.now - 41_000 }),
    ).toEqual({ kind: 'dot', mark: 'working', elapsed: '41s' })
  })

  it('shows motion instead of a number when no single turn can be dated', () => {
    // Several sessions running at once have no shared clock, and a reconnect
    // with no reliable start time has none at all.
    expect(
      resolveSidebarRowMark({
        ...base,
        status: 'running',
        runStartedAt: base.now - 41_000,
        manyRunning: true,
      }),
    ).toEqual({ kind: 'dot', mark: 'working', elapsed: null })
    expect(resolveSidebarRowMark({ ...base, status: 'running', runStartedAt: 0 }))
      .toEqual({ kind: 'dot', mark: 'working', elapsed: null })
  })

  it('draws the agent activity of a running turn, and Working when it is not known', () => {
    // The five core steps spell S·O·L·U·S. After a reconnect the activity is
    // not known until the next event, so the row shows the Working sweep.
    const running = { ...base, status: 'running' as const, runStartedAt: base.now - 2_000 }
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'think' } })).toEqual({ kind: 'dot', mark: 'thinking', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'read' } })).toEqual({ kind: 'dot', mark: 'reading', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'edit' } })).toEqual({ kind: 'dot', mark: 'editing', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'run' } })).toEqual({ kind: 'dot', mark: 'running', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'search' } })).toEqual({ kind: 'dot', mark: 'searching', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'reply' } })).toEqual({ kind: 'dot', mark: 'writing', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: 'other' } })).toEqual({ kind: 'dot', mark: 'working', elapsed: '2s' })
    expect(resolveSidebarRowMark({ ...running, live: { activity: null } })).toEqual({ kind: 'dot', mark: 'working', elapsed: '2s' })
  })

  it('shows Starting and Background with no clock', () => {
    // Neither has a turn to date: one has not begun, the other has ended.
    expect(resolveSidebarRowMark({ ...base, status: 'starting', runStartedAt: base.now - 2_000 }))
      .toEqual({ kind: 'dot', mark: 'starting', elapsed: null })
    expect(resolveSidebarRowMark({ ...base, status: 'background' }))
      .toEqual({ kind: 'dot', mark: 'background', elapsed: null })
  })

  it('shows Offline, with no clock, for a live state whose host is not reachable', () => {
    // The state can be old, so the row says so instead of claiming the work goes on.
    const offline = { live: { isHostOffline: true, activity: 'edit' as const } }
    expect(resolveSidebarRowMark({ ...base, status: 'running', runStartedAt: base.now - 2_000, ...offline }))
      .toEqual({ kind: 'dot', mark: 'offline', elapsed: null })
    expect(resolveSidebarRowMark({ ...base, status: 'starting', ...offline }))
      .toEqual({ kind: 'dot', mark: 'offline', elapsed: null })
    expect(resolveSidebarRowMark({ ...base, status: 'background', ...offline }))
      .toEqual({ kind: 'dot', mark: 'offline', elapsed: null })
    // A state that wants a person stays what it is: the host said it waits.
    expect(resolveSidebarRowMark({ ...base, status: 'approval', ...offline }))
      .toEqual({ kind: 'glyph', status: 'approval' })
  })

  it('gives Input, Approval, Limited, Plan, and Failed their line glyphs over unread output and work', () => {
    for (const status of ['question', 'approval', 'limit', 'plan', 'error'] as const) {
      expect(resolveSidebarRowMark({ ...base, status, unread: true, runStartedAt: base.now - 1_000 }))
        .toEqual({ kind: 'glyph', status })
    }
  })

  it('shows the Done check for finished work that is not read', () => {
    expect(resolveSidebarRowMark({ ...base, status: 'idle', unread: true }))
      .toEqual({ kind: 'glyph', status: 'finished' })
    expect(resolveSidebarRowMark({ ...base, status: 'starting', unread: true }))
      .toEqual({ kind: 'glyph', status: 'finished' })
  })


  it('gives each shelf its own clock, and only when the row is on it', () => {
    expect(
      resolveSidebarRowMark({
        ...base,
        lifecycle: 'snoozed',
        snoozedUntil: base.now + 3 * 3_600_000,
      }),
    ).toEqual({ kind: 'wake', label: '3h' })
    expect(
      resolveSidebarRowMark({
        ...base,
        lifecycle: 'completed',
        completedAt: base.now - 6 * 3_600_000,
      }),
    ).toEqual({ kind: 'age', label: '6h' })
  })

  it('says nothing at all about a quiet active row', () => {
    // An empty slot is the point: a row with nothing to report must not invent
    // something so the column looks uniform.
    expect(resolveSidebarRowMark(base)).toBeNull()
  })

  it('keeps a resting pinned session quiet after completion', () => {
    const pinned = { ...base, isPinned: true, lifecycle: 'completed' as const, completedAt: base.now - 60_000 }
    expect(resolveSidebarRowMark(pinned)).toBeNull()
    expect(resolveSidebarRowMark({ ...pinned, status: 'running', runStartedAt: base.now - 2_000 }))
      .toEqual({ kind: 'dot', mark: 'working', elapsed: '2s' })
  })
})

describe('shouldRecedeRow', () => {
  it('steps back quiet work so the loud rows are the ones the eye lands on', () => {
    expect(shouldRecedeRow('idle', false, false, false)).toBe(true)
    expect(shouldRecedeRow('running', false, false, false)).toBe(true)
    expect(shouldRecedeRow('done', false, false, false)).toBe(true)
  })

  it('never recedes a row that wants a person', () => {
    // Recession is how the column ranks itself now, so anything asking a
    // question, holding unread output, or returning from a snooze has to be
    // exempt — otherwise the states that need a human are the ones that fade.
    expect(shouldRecedeRow('question', false, false, false)).toBe(false)
    expect(shouldRecedeRow('error', false, false, false)).toBe(false)
    expect(shouldRecedeRow('idle', true, false, false)).toBe(false)
    expect(shouldRecedeRow('idle', false, true, false)).toBe(false)
  })

  it('never recedes the row you are reading', () => {
    expect(shouldRecedeRow('idle', false, false, true)).toBe(false)
    expect(shouldRecedeRow('running', false, false, true)).toBe(false)
  })
})

describe('isWorkingStatus', () => {
  it('folds a row whose agent is busy without the user, and keeps a row that needs the user', () => {
    // WHY: the Working section hides work that does not need you. A rate-limit
    // wait resumes without the user, so it folds too; a question, a plan, or an
    // error asks for the user and must stay in sight.
    const statuses: SidebarStatus[] = ['question', 'error', 'plan', 'limit', 'running', 'background', 'idle', 'done']
    expect(statuses.filter(isWorkingStatus)).toEqual(['limit', 'running', 'background'])
  })
})

describe('isInWorkingSection', () => {
  it('folds a busy row away and keeps a row that came back to the user', () => {
    // WHY: every row is one session, so a session linked to a task folds into
    // Working like any other while its agent is busy without the user.
    for (const status of ['running', 'background', 'limit'] satisfies SidebarStatus[]) {
      expect(isInWorkingSection({ status })).toBe(true)
    }
    expect(isInWorkingSection({ status: 'question' })).toBe(false)
  })
})

describe('sortRowsByReturn', () => {
  it('puts the row that most recently came back to the user on top', () => {
    // WHY: a row that leaves the Working section has something new for you, so
    // it lands on top of its section instead of in its old place.
    const older = task('older', 'idle', { createdAt: 1_000 })
    const newer = task('newer', 'idle', { createdAt: 2_000 })
    const returned = task('returned', 'question', { createdAt: 500 })
    const returnedAt = new Map([['returned', 3_000]])

    expect(
      sortRowsByReturn([older, newer, returned], (row) => returnedAt.get(row.id) ?? row.createdAt)
        .map((row) => row.id),
    ).toEqual(['returned', 'newer', 'older'])
  })

  it('keeps rows that never ran in creation order, newest first', () => {
    const rows = [
      task('a', 'idle', { createdAt: 1_000 }),
      task('b', 'idle', { createdAt: 3_000 }),
      task('c', 'idle', { createdAt: 2_000 }),
    ]
    expect(sortRowsByReturn(rows, (row) => row.createdAt).map((row) => row.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('tabRowBranchName', () => {
  it('names the live branch over the recorded one', () => {
    const checkout = { branch: 'feature/live', targetBranch: 'main' }
    expect(tabRowBranchName({ checkout, branch: 'feature/live' }, 'main')).toBe('feature/live')
  })

  it('names the recorded branch when the folder has no checkout now, as the closed row does', () => {
    // The checkout was deleted: the host reads no repository, but the session still worked on main.
    expect(tabRowBranchName({ checkout: null, branch: null }, 'main')).toBe('main')
    expect(tabRowBranchName({ checkout: null, branch: null }, undefined)).toBeNull()
  })

  it('keeps a detached checkout without a branch', () => {
    const detached = { branch: null, detachedHeadSha: 'abc123', targetBranch: 'main' }
    expect(tabRowBranchName({ checkout: detached, branch: null }, 'main')).toBeNull()
  })
})
