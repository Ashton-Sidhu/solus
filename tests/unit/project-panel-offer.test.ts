import { describe, expect, test } from 'bun:test'
import type { GitCheckout, GitState, ThreadGoal } from '@solus/contracts/types'
import { offersProjectPanel } from '@solus/workspace-ui/components/project-panel/lib/panel-offer'

// The panel is for technical work: a person writing in a plain folder never
// sees it, and a person in a repository always can open it.
const repositoryStatus = { repoRoot: '/work/app' } as GitState
const checkout = { branch: 'main', repoRoot: '/work/app' } as GitCheckout
const goal = { objective: 'Ship the release' } as ThreadGoal

describe('project panel offer', () => {
  test('is offered in a Git repository', () => {
    expect(offersProjectPanel({ checkout: null, status: repositoryStatus }, null)).toBe(true)
    expect(offersProjectPanel({ checkout, status: undefined }, null)).toBe(true)
  })

  test('is not offered in a folder that is not a Git repository', () => {
    expect(offersProjectPanel({ checkout: null, status: null }, null)).toBe(false)
  })

  test('is not offered before the host says whether the folder is a repository', () => {
    expect(offersProjectPanel({ checkout: null, status: undefined }, undefined)).toBe(false)
  })

  test('is offered outside a repository while the session has a goal, the only place it shows', () => {
    expect(offersProjectPanel({ checkout: null, status: null }, goal)).toBe(true)
  })
})
