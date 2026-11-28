import { describe, expect, test } from 'bun:test'
import {
  buildProjectFolders,
  buildProjectListItems,
  type ProjectFolderInput,
  type ProjectListInput,
} from '@solus/workspace-ui/components/session/lib/sidebar-project-folders'
import {
  CLOSED_FOLDERS_STORAGE_KEY,
  SidebarFolderState,
} from '@solus/workspace-ui/components/session/lib/sidebar-folder-state.svelte'
import type { DraftRow } from '@solus/workspace-ui/components/session/lib/draft-list'
import type { SidebarSession } from '@solus/workspace-ui/components/session/lib/sidebar-rows'
import type { ListProjectOption } from '@solus/workspace-ui/components/ui/list-page/list-page'

function row(id: string, groupKey: string, overrides: Partial<SidebarSession> = {}): SidebarSession {
  // SAFETY: the project view reads only identity, project, start, and attention from a row.
  return {
    id,
    key: id,
    groupKey,
    projectLabel: groupKey,
    createdAt: 0,
    status: 'idle',
    unread: false,
    lifecycle: 'active',
    ...overrides,
  } as SidebarSession
}

function draft(draftId: string, groupKey: string): DraftRow {
  // SAFETY: the project view reads only a draft's id, project, and label.
  return { draftId, groupKey, projectLabel: groupKey } as DraftRow
}

function project(key: string, label = key): ListProjectOption {
  return { key, projectKey: `/repos/${key}`, serverId: 'local', label, available: true }
}

function folderInput(overrides: Partial<ProjectFolderInput> = {}): ProjectFolderInput {
  return {
    drafts: [],
    sessions: [],
    shelfRevealRowId: null,
    projects: [],
    folderView: () => 'preview',
    nestedSessionsFor: () => [],
    sentAt: () => 0,
    ...overrides,
  }
}

function list(overrides: Partial<ProjectListInput> = {}) {
  return buildProjectListItems({
    ...folderInput(),
    shared: [],
    pinned: [],
    snoozed: [],
    completed: [],
    isSharedOpen: true,
    isSnoozedOpen: true,
    isCompletedOpen: true,
    ...overrides,
  })
}

describe('the sidebar project view', () => {
  test('previews six sessions per folder, with the open session and hidden attention visible', () => {
    const sessions = Array.from({ length: 9 }, (_, index) => row(`a${index}`, 'alpha'))
    sessions[6].status = 'approval'
    sessions[8].unread = true
    const items = list({ sessions, shelfRevealRowId: 'a8', drafts: [draft('d1', 'alpha')] })

    expect(items.map((item) => item.key)).toEqual([
      'folder:alpha', 'draft:d1', 'a0:card', 'a1:card', 'a2:card', 'a3:card',
      'a4:card', 'a5:card', 'a8:card', 'folder-reveal:alpha',
    ])
    expect(items[0]).toMatchObject({ folder: { count: 10, hasHiddenAttention: true } })
    expect(items.at(-1)).toMatchObject({ hiddenCount: 2, showsAllSessions: false })

    const sevenSessions = list({ sessions: [...sessions.slice(0, 6), sessions[8]], shelfRevealRowId: 'a8' })
    expect(sevenSessions[0]).toMatchObject({ folder: { hasHiddenAttention: false } })
    expect(sevenSessions.at(-1)?.key).toBe('a8:card')
  })

  test('reveals one folder at a time and keeps the Show less control in that folder', () => {
    const sessions = ['alpha', 'beta'].flatMap((key) =>
      Array.from({ length: 8 }, (_, index) => row(`${key}-${index}`, key)),
    )
    const items = list({
      sessions,
      shelfRevealRowId: 'alpha-7',
      folderView: (key) => key === 'alpha' ? 'all' : 'preview',
      nestedSessionsFor: (row) => row.id.endsWith('-6') ? [{ attention: 'awaiting', unread: false }] : [],
    })

    expect(items[0]).toMatchObject({ folder: { hasHiddenAttention: false } })
    expect(items[9]).toMatchObject({ key: 'folder-reveal:alpha', hiddenCount: 1, showsAllSessions: true })
    expect(items[10]).toMatchObject({ folder: { hasHiddenAttention: true } })
    expect(items.at(-1)).toMatchObject({ key: 'folder-reveal:beta', hiddenCount: 2, showsAllSessions: false })
  })

  test('search lists every matching row without a reveal control', () => {
    const sessions = Array.from({ length: 9 }, (_, index) => row(`match-${index}`, 'alpha', { unread: true }))
    const items = list({ sessions, folderView: () => 'search' })
    expect(items[0]).toMatchObject({ folder: { isOpen: true, hasHiddenAttention: false } })
    expect(items.slice(1).map((item) => item.key)).toEqual(sessions.map((session) => `${session.key}:card`))
  })

  test('puts each session in its project folder, in the column’s project order', () => {
    // WHY: the project view exists to answer "what is going on in this
    // project". Folders follow the order the project filter already shows, so
    // switching views does not reshuffle the projects the person knows.
    const items = list({
      sessions: [row('a1', 'alpha', { createdAt: 1 }), row('b1', 'beta'), row('a2', 'alpha', { createdAt: 2 })],
      projects: [project('beta'), project('alpha'), project('gamma')],
    })
    expect(items.map((item) => item.key)).toEqual([
      'folder:beta',
      'b1:card',
      'folder:alpha',
      'a2:card',
      'a1:card',
    ])
    expect(items[2]).toMatchObject({ kind: 'folder', folder: { label: 'alpha', count: 2, isOpen: true } })
  })

  test('shows only the folders the project filter leaves', () => {
    // WHY: the filter scopes the rows upstream; a project with no row in the
    // scoped list must not leave an empty folder behind.
    const items = list({
      sessions: [row('a1', 'alpha')],
      projects: [project('alpha'), project('beta')],
    })
    expect(items.filter((item) => item.kind === 'folder').map((item) => item.key)).toEqual(['folder:alpha'])
  })

  test('keeps shared, snoozed, and settled sessions on their shelves, out of the folders', () => {
    // WHY: a folder holds the person's open work. Other people's sessions and
    // shelved ones stay where the status view keeps them.
    const items = list({
      sessions: [row('a1', 'alpha')],
      shared: [row('s1', 'alpha')],
      snoozed: [row('z1', 'alpha', { lifecycle: 'snoozed' })],
      completed: [row('c1', 'alpha', { lifecycle: 'completed' })],
      projects: [project('alpha')],
    })
    expect(items.map((item) => item.key)).toEqual([
      'folder:alpha',
      'a1:card',
      'header:shared',
      's1:card',
      'header:snoozed',
      'z1:slim',
      'header:completed',
      'c1:slim',
    ])
    expect(items.find((item) => item.key === 'a1:card')).toMatchObject({ folderKey: 'alpha' })
    expect(items.find((item) => item.key === 's1:card')).not.toHaveProperty('folderKey')
  })

  test('orders a folder by the person’s latest sent prompt, newest first', () => {
    // WHY: the session you just talked to is the one you look for next. A
    // session you have not sent to here keeps its place by when it started.
    const sentAt = new Map([['old', 500]])
    const [alpha] = buildProjectFolders(folderInput({
      sessions: [row('old', 'alpha', { createdAt: 100 }), row('new', 'alpha', { createdAt: 300 })],
      projects: [project('alpha')],
      sentAt: (task) => sentAt.get(task.id) ?? 0,
    }))
    expect(alpha.rows.map((task) => task.id)).toEqual(['old', 'new'])
  })

  test('does not move a row for agent activity', () => {
    // WHY: an agent's reply, a wake, or an automation's prompt must not move
    // rows under the pointer. Only the person's own sends reorder a folder.
    const [alpha] = buildProjectFolders(folderInput({
      sessions: [
        row('quiet', 'alpha', { createdAt: 200 }),
        row('busy', 'alpha', { createdAt: 100, status: 'running', runStartedAt: 9_000, unread: true }),
      ],
      projects: [project('alpha')],
    }))
    expect(alpha.rows.map((task) => task.id)).toEqual(['quiet', 'busy'])
  })

  test('a closed folder shows its count, a dot for a hidden session that needs you, and the row on screen', () => {
    const sessions = [
      row('reading', 'alpha', { status: 'question' }),
      row('asks', 'alpha', { status: 'question' }),
      row('idle', 'alpha'),
    ]
    const closed = (shelfRevealRowId: string | null, rows = sessions) =>
      buildProjectFolders(folderInput({
        sessions: rows,
        projects: [project('alpha')],
        folderView: () => 'closed',
        shelfRevealRowId,
      }))[0]
    const folder = closed('reading')
    expect(folder.folder).toMatchObject({ isOpen: false, count: 3, hasHiddenAttention: true })
    // The conversation you read never disappears into a folder.
    expect(folder.rows.map((task) => task.id)).toEqual(['reading'])
    // The row on screen is not hidden, so it raises no dot by itself.
    expect(closed('reading', [sessions[0], sessions[2]]).folder.hasHiddenAttention).toBe(false)
    // Unread output wants you as much as a question does.
    expect(closed(null, [row('done', 'alpha', { unread: true })]).folder.hasHiddenAttention).toBe(true)
  })

  test('a draft leads its project folder, and a project with only a draft still has one', () => {
    // WHY: the project view answers "what is going on in this project". A
    // prompt the person has written for a project is part of that answer, so
    // it files under the project rather than above every folder.
    const items = list({
      drafts: [draft('d-beta', 'beta'), draft('d-alpha', 'alpha')],
      sessions: [row('a1', 'alpha')],
      projects: [project('alpha'), project('beta')],
    })
    expect(items.map((item) => item.key)).toEqual([
      'folder:alpha',
      'draft:d-alpha',
      'a1:card',
      'folder:beta',
      'draft:d-beta',
    ])
    expect(items.find((item) => item.key === 'draft:d-alpha')).toMatchObject({ folderKey: 'alpha' })
    expect(items.find((item) => item.key === 'folder:beta')).toMatchObject({ folder: { count: 1, label: 'beta' } })
    expect(items.some((item) => item.kind === 'drafts-divider')).toBe(false)
  })

  test('a closed folder counts its drafts and hides them', () => {
    // WHY: a draft needs nobody, so a closed folder keeps it out of the way;
    // the count still says the folder holds it.
    const [folder] = buildProjectFolders(folderInput({
      drafts: [draft('d1', 'alpha')],
      sessions: [row('a1', 'alpha')],
      projects: [project('alpha')],
      folderView: () => 'closed',
    }))
    expect(folder.folder.count).toBe(2)
    expect(folder.drafts).toEqual([])
  })

  test('names a project the workspace does not know by its rows', () => {
    const [folder] = buildProjectFolders(folderInput({
      sessions: [row('x1', 'repo-key', { projectLabel: 'scratch' })],
    }))
    expect(folder.folder).toMatchObject({ key: 'repo-key', label: 'scratch', project: null })
  })

  test('pinned rows sit above project folders without a header', () => {
    // WHY: pins must stay above active sessions in both sidebar views.
    const items = list({
      sessions: [row('active', 'alpha')],
      shared: [row('sh1', 'alpha')],
      pinned: [{ pin: { sessionId: 'p1', serverId: 'local', provider: 'claude', title: 'p1', cwd: '/repo', pinnedAt: 0 }, row: null }],
      snoozed: [row('s1', 'alpha', { lifecycle: 'snoozed' })],
    })
    const headers = items.filter((item) => item.kind === 'header').map((item) => item.key)
    expect(headers).toEqual(['header:shared', 'header:snoozed'])
    expect(items.map((item) => item.key).slice(0, 3)).toEqual(['pinned:local:p1', 'folder:alpha', 'active:card'])
  })
})

describe('folder open state', () => {
  function memoryStorage() {
    const values = new Map<string, string>()
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    }
  }

  test('is kept per project across reloads', () => {
    const storage = memoryStorage()
    const first = new SidebarFolderState(storage)
    expect(first.isOpen('alpha')).toBe(true)
    first.toggle('alpha')
    const reloaded = new SidebarFolderState(storage)
    expect(reloaded.isOpen('alpha')).toBe(false)
    expect(reloaded.isOpen('beta')).toBe(true)
  })

  test('a damaged saved value opens every folder', () => {
    const storage = memoryStorage()
    storage.setItem(CLOSED_FOLDERS_STORAGE_KEY, '{"not":"a list"}')
    expect(new SidebarFolderState(storage).isOpen('alpha')).toBe(true)
  })

  test('the reveal choice stays with its folder and resets on reload', () => {
    const storage = memoryStorage()
    const first = new SidebarFolderState(storage)
    first.toggleSessionPreview('alpha')
    expect(first.showsAllSessions('alpha')).toBe(true)
    expect(first.showsAllSessions('beta')).toBe(false)
    first.toggle('alpha')
    first.toggle('alpha')
    expect(first.showsAllSessions('alpha')).toBe(true)
    expect(new SidebarFolderState(storage).showsAllSessions('alpha')).toBe(false)
    first.toggleSessionPreview('alpha')
    expect(first.showsAllSessions('alpha')).toBe(false)
  })
})
