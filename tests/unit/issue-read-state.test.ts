import { afterEach, describe, expect, test } from 'bun:test'
import { issueKey } from '@solus/contracts/task-sources'
import { getDatabase } from '@solus/server/db/database'
import { markTaskRead } from '@solus/server/data/tasks/task'
import { loadTask, upsertProviderTask } from '@solus/server/data/tasks/task-store'
import { githubIssue } from './helpers/task-fixtures'
import { resetTestDatabase } from './helpers/test-db'

// WHY: a host is shared by several people, and each of them reads an issue on
// their own. A read mark is one person's state: marking an issue read must not
// mark it read for anybody else on the host.

afterEach(async () => {
  await resetTestDatabase()
})

describe('the read mark of an issue', () => {
  test('belongs to the person who set it', async () => {
    const issue = githubIssue(1)
    await getDatabase().transaction((db) => upsertProviderTask(db, issue, 5_000))
    const id = issueKey(issue.ref)

    const read = await markTaskRead(id, 'local:alice', true)
    expect(read.lastReadAt).toBeNumber()
    expect((await loadTask(id, getDatabase(), 'local:alice'))?.lastReadAt).toBe(read.lastReadAt!)
    expect((await loadTask(id, getDatabase(), 'acct-bob'))?.lastReadAt).toBeUndefined()

    await markTaskRead(id, 'local:alice', false)
    expect((await loadTask(id, getDatabase(), 'local:alice'))?.lastReadAt).toBeUndefined()
  })
})
