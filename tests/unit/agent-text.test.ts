import { describe, expect, test } from 'bun:test'
import type { User } from '@solus/contracts/user'
import { agentTextOf, attachedFileLines, turnTextOf } from '@solus/server/execution/sessions/agent-text'

// docs/plans/turn-request.md decision 4: one function writes the text the agent
// receives. People read the shown text; the agent also reads who wrote a
// suggestion and the turn's files and references, in the places the composer
// puts them, so a queue edit can build the same text again from new words.

const alice: User = { id: { kind: 'local', localId: 'h1' }, displayName: 'Alice' }
const maya: User = { id: { kind: 'guest', guestId: 'g1' }, displayName: 'Maya' }

describe('agentTextOf', () => {
  test('a typed prompt is its files, its words, then its references', () => {
    expect(agentTextOf({ shown: 'Fix the parser' })).toBe('Fix the parser')
    expect(agentTextOf({ shown: 'Fix the parser', files: '[Attached file: /tmp/a.log]', references: '[Referenced Plan: P]\nFile path: /p.md' }))
      .toBe('[Attached file: /tmp/a.log]\n\nFix the parser\n\n[Referenced Plan: P]\nFile path: /p.md')
  })

  test('a suggestion names its guest and its sender before the words, after the files', () => {
    // WHY: the agent must not take a guest's words as the sender's, and the agent
    // and the Lab rely on this exact line.
    const text = agentTextOf({ shown: '/logout', files: attachedFileLines(['/up/a.md', '/up/b.md']) }, { author: alice, suggestedBy: maya })
    expect(text).toBe('[Attached file: /up/a.md]\n[Attached file: /up/b.md]\n\nMessage from guest Maya, sent by Alice:\n\n/logout')
  })

  test('the people of a turn without a suggestion add nothing', () => {
    expect(agentTextOf({ shown: 'hello' }, { author: alice })).toBe('hello')
  })
})

describe('turnTextOf', () => {
  test('reads back the parts a composer wrote, so a rebuild with the same words is the same text', () => {
    const composed = { prompt: '[Attached file: /tmp/a.log]\n\nFix it\n\n[Referenced Work: W]', displayPrompt: 'Fix it', queueAttachmentContext: '[Attached file: /tmp/a.log]' }
    const text = turnTextOf(composed)
    expect(text).toEqual({ shown: 'Fix it', files: '[Attached file: /tmp/a.log]', references: '[Referenced Work: W]' })
    expect(agentTextOf(text)).toBe(composed.prompt)
  })

  test('the words are found where the composer put them, not where they also appear later', () => {
    // WHY: the old edit replaced the last copy of the words, which could sit inside a referenced plan.
    const text = turnTextOf({ prompt: 'plan\n\n[Referenced Plan: P]\nplan', displayPrompt: 'plan' })
    expect(text).toEqual({ shown: 'plan', references: '[Referenced Plan: P]\nplan' })
  })

  test('blocks between the files and the words stay where they were', () => {
    const composed = { prompt: '[Attached file: /n.md]\n\nReference context\n\nOld text', displayPrompt: 'Old text', queueAttachmentContext: '[Attached file: /n.md]' }
    expect(turnTextOf(composed)).toEqual({ shown: 'Old text', files: '[Attached file: /n.md]', context: 'Reference context' })
    expect(agentTextOf({ ...turnTextOf(composed)!, shown: 'New text' })).toBe('[Attached file: /n.md]\n\nReference context\n\nNew text')
  })

  test('a prompt with no shown text is its words alone', () => {
    expect(turnTextOf({ prompt: 'A report' })).toEqual({ shown: 'A report' })
  })

  test('words that are not whole blocks of the prompt give no parts: the rest of the prompt is not known', () => {
    expect(turnTextOf({ prompt: 'prefix Fix it', displayPrompt: 'Fix it' })).toBeNull()
  })
})
