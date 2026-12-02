import { describe, expect, test } from 'bun:test'
import { delegatedRows, nestedRequestMark, nestedRowParents, nestedStateMarks, visibleNestedSessions } from '@solus/workspace-ui/components/session/lib/session-tree'
import type { SidebarSession } from '@solus/workspace-ui/components/session/lib/sidebar-rows'
import { parentSessionIdOf } from '@solus/workspace-ui/contexts/workspace/session.utils'

type Row = Pick<SidebarSession, 'id' | 'lifecycle'>

function active(id: string): Row {
  return { id, lifecycle: 'active' }
}

describe('sidebar session tree', () => {
  test('a delegated session nests under the row of the session that started it', () => {
    // WHY: an agent that delegates work starts sessions the user did not open.
    // Listing each one as a peer of its parent loses who started what.
    const parents = nestedRowParents(
      [active('parent-tab'), active('child-tab')],
      new Map([['child-tab', 'parent-session']]),
      new Map([['parent-session', 'parent-tab'], ['child-session', 'child-tab']]),
    )
    expect([...parents]).toEqual([['child-tab', 'parent-tab']])
  })

  test('a chain of delegations nests under its top row, one level deep', () => {
    const parents = nestedRowParents(
      [active('root'), active('child'), active('grandchild')],
      new Map([['child', 'root-session'], ['grandchild', 'child-session']]),
      new Map([['root-session', 'root'], ['child-session', 'child'], ['grandchild-session', 'grandchild']]),
    )
    expect(parents.get('child')).toBe('root')
    expect(parents.get('grandchild')).toBe('root')
  })

  test('a session whose parent has no row keeps its own row', () => {
    // WHY: nesting changes where a session is listed. It must never hide one.
    const parents = nestedRowParents(
      [active('child')],
      new Map([['child', 'closed-parent-session']]),
      new Map([['child-session', 'child']]),
    )
    expect(parents.size).toBe(0)
  })

  test('a parent on a shelf takes no children, so the child stays visible', () => {
    // WHY: shelved rows are slim and draw no sessions under them.
    const parents = nestedRowParents(
      [{ id: 'parent', lifecycle: 'snoozed' }, active('child')],
      new Map([['child', 'parent-session']]),
      new Map([['parent-session', 'parent']]),
    )
    expect(parents.size).toBe(0)
  })

  test('a cycle nests nothing', () => {
    const parents = nestedRowParents(
      [active('a'), active('b')],
      new Map([['a', 'b-session'], ['b', 'a-session']]),
      new Map([['a-session', 'a'], ['b-session', 'b']]),
    )
    expect(parents.size).toBe(0)
  })

  test('a collapsed row hides its delegated sessions but not the one on screen', () => {
    // WHY: a click on the parent folds its tree away, but folding must never
    // hide the session the user is reading.
    const nested = [{ tabId: 'a' }, { tabId: 'b' }, {}]
    expect(visibleNestedSessions(nested, false, 'b')).toEqual(nested)
    expect(visibleNestedSessions(nested, true, null)).toEqual([])
    expect(visibleNestedSessions(nested, true, 'b')).toEqual([{ tabId: 'b' }])
  })
})

describe('the marks a row stacks for the sessions it started', () => {
  test('each state once, what wants the person first, then working', () => {
    // WHY: a folded drawer must not hide a session that asks a question or
    // still works. The stack is a summary, so a state appears once however
    // many sessions share it.
    expect(
      nestedStateMarks([
        { attention: 'running' },
        { attention: 'idle' },
        { attention: 'running' },
        { attention: 'awaiting' },
      ]),
    ).toEqual([{ kind: 'glyph', status: 'question' }, { kind: 'dot', mark: 'working' }])
  })

  test('a session that finished does not make the row read as finished', () => {
    // WHY: the stack takes the slot of a quiet row. A Finished check there
    // says the row's own session completed when only a session it started did.
    const finishedUnread = { attention: 'idle' as const, unread: true }
    expect(nestedStateMarks([finishedUnread])).toEqual([])
  })

  test('tells Approval from Input, and a failure leads the stack', () => {
    // WHY: a permission request and a question want different answers, so a
    // folded drawer must say which one waits.
    expect(
      nestedStateMarks([
        { attention: 'awaiting' },
        { attention: 'approval' },
        { attention: 'error' },
      ]),
    ).toEqual([{ kind: 'glyph', status: 'error' }, { kind: 'glyph', status: 'approval' }, { kind: 'glyph', status: 'question' }])
  })

  test('work in flight is one dot mark: Working while one runs, else Starting', () => {
    // WHY: no single activity is true of several sessions, so the stack
    // shows the Working sweep; a session that only connects shows Starting.
    expect(nestedStateMarks([{ attention: 'starting' }])).toEqual([{ kind: 'dot', mark: 'starting' }])
    expect(
      nestedStateMarks([
        { attention: 'starting' },
        { attention: 'running' },
      ]),
    ).toEqual([{ kind: 'dot', mark: 'working' }])
  })

  test('quiet sessions add no mark', () => {
    expect(nestedStateMarks([{ attention: 'idle' }])).toEqual([])
  })

  test('a session that asks takes the slot from a row that waits on its agents', () => {
    // WHY: a row that waits on its agents shows its own Delegating dots, and
    // the stack shows only on a quiet row. So a folded row hid the question
    // that held all of its work, and read as busy when it waited on you.
    const delegating = { kind: 'dot', mark: 'delegating', elapsed: null } as const
    const asked = nestedStateMarks([
      { attention: 'running' },
      { attention: 'awaiting' },
    ])
    expect(nestedRequestMark(delegating, asked)).toEqual({ kind: 'glyph', status: 'question' })
    // Unread output on the row is lower in rank than a request.
    expect(nestedRequestMark({ kind: 'glyph', status: 'finished' }, asked)).toEqual({ kind: 'glyph', status: 'question' })
    // An approval leads a question, as in the stack.
    expect(nestedRequestMark(delegating, nestedStateMarks([{ attention: 'awaiting' }, { attention: 'approval' }])))
      .toEqual({ kind: 'glyph', status: 'approval' })
  })

  test('the row keeps its own request, and a child that failed or works takes nothing', () => {
    // WHY: the row's own question is the one to answer first. A failed or
    // working child is reported to its parent; there is nothing to answer.
    const asked = nestedStateMarks([{ attention: 'awaiting' }])
    expect(nestedRequestMark({ kind: 'glyph', status: 'plan' }, asked)).toBeNull()
    const delegating = { kind: 'dot', mark: 'delegating', elapsed: null } as const
    expect(nestedRequestMark(delegating, nestedStateMarks([{ attention: 'error' }, { attention: 'running' }]))).toBeNull()
  })

})

describe('delegated rows', () => {
  test('the rows a settle or archive carries are every delegated session under it, at any depth', () => {
    // WHY: a finished session's delegated sessions must leave the list with
    // it. Left behind, they lose their parent row and show as rows of their own.
    const sessions = new Map([
      ['root', { id: 'root-session' }],
      ['child', { id: 'child-session', parentSessionId: 'root-session' }],
      ['grandchild', { id: 'grandchild-session', parentSessionId: 'child-session' }],
      ['other-child', { id: 'other-session', parentSessionId: 'other-root-session' }],
      ['cycle', { id: 'child-session', parentSessionId: 'grandchild-session' }],
    ])
    const rows = ['grandchild', 'root', 'other-child', 'child', 'cycle']
    expect(delegatedRows('root-session', rows, (row) => sessions.get(row) ?? null)).toEqual(['child', 'grandchild'])
    expect(delegatedRows('child-session', rows, (row) => sessions.get(row) ?? null)).toEqual(['grandchild'])
  })
})

describe('the parent a session nests under', () => {
  test('an independent session nests under the session that started it, as a delegated one does', () => {
    // WHY: independent means the session reports to no one, not that it has no
    // parent. Its starter's row must list it and show it working.
    expect(parentSessionIdOf({ startedBy: { kind: 'session', sessionId: 'starter' } })).toBe('starter')
    expect(parentSessionIdOf({ startedBy: { kind: 'session', sessionId: 'remote-starter', hostLabel: 'Studio' } })).toBe('remote-starter')
    expect(parentSessionIdOf({ startedBy: { kind: 'person', personKey: 'local' } })).toBeUndefined()
  })
})
