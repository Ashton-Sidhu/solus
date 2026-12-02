import { expect, test } from 'bun:test'
import { updateProgressText, type ProgressEntry } from '@solus/workspace-ui/contexts/updates/host-update-text'
import { listRows } from '@solus/workspace-ui/components/ui/sonner/toast-list'

// WHY: an "Update all" over many hosts is one toast. It must say which host is
// at which step, keep its rows still while they finish, and fill one bar,
// so the person reads a batch at a glance and is not sent toast after toast.

const running = (host: string, detail: string | null, fraction?: number): ProgressEntry =>
  ({ target: 'solus', version: '0.43.0', host, outcome: { phase: 'running', detail }, fraction })

test('a batch of Solus updates has one row for each host, and finished hosts keep their row', () => {
  const text = updateProgressText([
    { target: 'solus', version: '0.43.0', host: 'sidhu', outcome: { phase: 'succeeded' } },
    running('studio-mini', 'Waiting for active work', 1 / 3),
    running('build-box', null),
  ])
  expect(text.message).toBe('Updating 3 hosts…')
  expect(text.description).toBe('sidhu: Done\nstudio-mini: Waiting for active work\nbuild-box: Starting…')
  expect(text.list).toBe(true)
  expect(text.progress).toBeCloseTo((1 + 1 / 3 + 0) / 3)
})

test('a batch that mixes software names each update, and counts updates, not hosts', () => {
  const text = updateProgressText([
    running('sidhu', 'Downloading 40%', 0.4 / 3),
    { target: 'codex', version: '0.9.0', host: 'sidhu', outcome: { phase: 'failed', error: 'disk full' } },
  ])
  expect(text.message).toBe('Installing 2 updates…')
  expect(text.description).toBe('Solus on sidhu: Downloading 40%\nCodex on sidhu: Failed')
})

test('one update names its host in the title and fills the bar by its steps', () => {
  const text = updateProgressText([running('sidhu', 'Step 1 of 3 · Downloading 78%', 0.26)])
  expect(text).toEqual({ message: 'Updating Solus on sidhu…', description: 'Step 1 of 3 · Downloading 78%', progress: 0.26, list: false })
})

test('agent updates alone report no progress, so the bar does not sit at zero', () => {
  const codex = (host: string): ProgressEntry => ({ target: 'codex', version: '0.9.0', host, outcome: { phase: 'running', detail: null } })
  expect(updateProgressText([codex('sidhu'), codex('studio-mini')]).progress).toBeUndefined()
})

test('a long list shows its first rows and counts the rest', () => {
  expect(listRows('a\nb\nc')).toEqual({ rows: ['a', 'b', 'c'], hidden: 0 })
  expect(listRows('1\n2\n3\n4\n5\n6\n7')).toEqual({ rows: ['1', '2', '3', '4'], hidden: 3 })
})
