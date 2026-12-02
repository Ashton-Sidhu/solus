import { expect, test } from 'bun:test'
import { skillProgressLabel } from '@solus/client-core/skill-progress'

/** Desktop, web, and mobile show one set of words; a clone shows Git's own step and percentage. */
test('a clone shows Git\'s step and percentage, and each stage names what it does', () => {
  expect(skillProgressLabel({ operationId: 'a', phase: 'cloning' })).toBe('Cloning the repository…')
  expect(skillProgressLabel({ operationId: 'a', phase: 'cloning', percent: 42, detail: 'Receiving objects' })).toBe('Receiving objects · 42%')
  expect(skillProgressLabel({ operationId: 'a', phase: 'reading', detail: 'fframes.studio' })).toBe('Reading the skills of fframes.studio…')
  expect(skillProgressLabel({ operationId: 'a', phase: 'installing', agents: ['claude-code', 'codex'] })).toBe('Installing for Claude Code, Codex…')
})
