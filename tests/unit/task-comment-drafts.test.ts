import { describe, expect, test } from 'bun:test'
import { commentDraftKey, TaskCommentDrafts } from '@solus/workspace-ui/contexts/tasks/comment-drafts'

const issueId = 'jira:site:12001'
const jira = commentDraftKey('host-a', issueId, 'team', ['account'])

describe('issue comment drafts on desktop and web', () => {
  test('restores text and audience only for the same issue and scope', () => {
    const drafts = new TaskCommentDrafts()
    drafts.edit(jira, { audience: 'public' })
    drafts.edit(jira, { body: 'Keep this reply' })

    expect(drafts.get(commentDraftKey('host-a', issueId, 'team', ['account'])))
      .toEqual({ body: 'Keep this reply', audience: 'public' })
    for (const other of [
      commentDraftKey('host-b', issueId, 'team', ['account']),
      commentDraftKey('host-a', 'jira:site:12002', 'team', ['account']),
      commentDraftKey('host-a', issueId, 'other-team', ['account']),
      commentDraftKey('host-a', issueId, 'team', ['other-account']),
    ]) {
      expect(drafts.get(other)).toEqual({ body: '', audience: '' })
    }
  })

  test('keeps a failed draft and clears it after a successful retry', async () => {
    const drafts = new TaskCommentDrafts()
    drafts.edit(jira, { body: 'Customer reply', audience: 'public' })

    expect(await drafts.post(jira, 'Customer reply', true, async () => {
      throw new Error('Jira refused the comment')
    })).toBe(false)
    expect(drafts.get(jira)).toEqual({ body: 'Customer reply', audience: 'public' })

    expect(await drafts.post(jira, 'Customer reply', true, async (input) => {
      expect(input).toEqual({ draft: { body: 'Customer reply', audience: 'public' } })
    })).toBe(true)
    expect(drafts.get(jira)).toEqual({ body: '', audience: '' })
  })

  test('a late success keeps newer input and unlocks the draft', async () => {
    const drafts = new TaskCommentDrafts()
    drafts.edit(jira, { body: 'First reply', audience: 'public' })
    const response = Promise.withResolvers<void>()
    const posted = drafts.post(jira, 'First reply', true, () => response.promise)

    expect(drafts.get(jira).post).toBeDefined()
    drafts.edit(jira, { body: 'New note', audience: 'internal' })
    response.resolve()

    expect(await posted).toBe(false)
    expect(drafts.get(jira)).toEqual({ body: 'New note', audience: 'internal' })
  })

  test('forgetting a host clears its drafts and isolates a late post from a re-paired host', async () => {
    const drafts = new TaskCommentDrafts()
    const other = commentDraftKey('host-b', issueId, 'team', ['account'])
    drafts.edit(jira, { body: 'Old reply', audience: 'public' })
    drafts.edit(other, { body: 'Other host' })
    const response = Promise.withResolvers<void>()
    const posted = drafts.post(jira, 'Old reply', true, () => response.promise)

    drafts.forgetHost('host-a')
    expect(drafts.get(jira)).toEqual({ body: '', audience: '' })
    drafts.edit(jira, { body: 'New reply', audience: 'public' })
    response.resolve()

    expect(await posted).toBe(false)
    expect(drafts.get(jira)).toEqual({ body: 'New reply', audience: 'public' })
    expect(drafts.get(other).body).toBe('Other host')
  })
})
