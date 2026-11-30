import { describe, expect, it } from 'bun:test'
import { prOpenTarget } from '@solus/workspace-ui/components/session/lib/pr-open-target'
import type { PrChoice } from '@solus/workspace-ui/components/session/lib/sidebar-rows'
import { pullRequestFixture } from './__fixtures__/pull-request'

const choice: PrChoice = {
  number: 43,
  title: 'Fix navigation',
  targetScope: 'github.com/acme/repo',
  url: 'https://github.com/acme/repo/pull/43',
  pullRequest: null,
}

describe("a session's pull request choice", () => {
  // The link is the page a refused pull request falls back to; the
  // repository says where it opens, so the caller needs to add only a host.
  it('opens with its link and its repository', () => {
    expect(prOpenTarget(choice)).toEqual({
      number: 43,
      title: 'Fix navigation',
      url: choice.url,
      expectedRepo: { host: 'github.com', owner: 'acme', repo: 'repo' },
    })
  })

  it('names no repository for a choice scoped to a project folder', () => {
    expect(prOpenTarget({ ...choice, targetScope: '/code/repo' }).expectedRepo).toBeUndefined()
  })

  it("uses the pull request's current title, link, and repository when it has them", () => {
    const pullRequest = pullRequestFixture(43, { title: 'Current title' })
    expect(prOpenTarget({ ...choice, url: null, pullRequest })).toEqual({
      number: 43, title: 'Current title', url: pullRequest.url, expectedRepo: pullRequest.baseRepo,
    })
  })

  it('opens with its number alone, without inventing a link', () => {
    expect(prOpenTarget({ ...choice, url: null }).url).toBeNull()
  })
})
