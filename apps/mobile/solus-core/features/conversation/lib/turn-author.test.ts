import type { User } from '@solus/contracts/user'
import { describe, expect, it } from 'vite-plus/test'
import { otherAuthor, queueAfterTurnPlaceholder, remindLabel, requestWaitsOn, waitingForLabel } from './turn-author'

const bob: User = { id: { kind: 'account', accountId: 'bob' }, displayName: 'Bob Stone' }
const alice: User = { id: { kind: 'account', accountId: 'alice' }, displayName: 'Alice Lee' }

describe('requestWaitsOn', () => {
  it('lets only the turn author answer a card of their turn', () => {
    // Decision 4: a teammate sees the card but waits on its author.
    expect(requestWaitsOn({ turnAuthor: bob }, alice.id)).toBe(bob)
    expect(requestWaitsOn({ turnAuthor: bob }, { kind: 'account', accountId: 'bob' })).toBeNull()
  })

  it('keeps a card of the host own work answerable', () => {
    expect(requestWaitsOn({}, alice.id)).toBeNull()
  })

  it('does not make a card someone else before the host names the reader', () => {
    expect(requestWaitsOn({ turnAuthor: bob }, null)).toBeNull()
  })

  it('compares the kind of id, not only its value', () => {
    expect(requestWaitsOn({ turnAuthor: bob }, { kind: 'local', localId: 'bob' })).toBe(bob)
  })
})

describe('labels', () => {
  it('names the author by their first name', () => {
    expect(waitingForLabel(bob)).toBe('Waiting for Bob')
    expect(remindLabel(bob)).toBe('Remind Bob')
  })

  it('says that a message queues after another person turn', () => {
    expect(queueAfterTurnPlaceholder(otherAuthor(bob, alice.id))).toBe("Send to queue after Bob's turn")
  })

  it('keeps the steer wording for the reader own turn', () => {
    expect(queueAfterTurnPlaceholder(otherAuthor(alice, alice.id))).toBeNull()
  })
})
