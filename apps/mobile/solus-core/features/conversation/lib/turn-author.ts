import { sameUser, type User, type UserId } from '@solus/contracts/user'

/**
 * A turn runs on the login of the person who started it, and only that person
 * answers its cards (docs/plans/provider-terms-compliance.md decisions 3 and 4).
 * These rules read whose turn it is from the reader's side.
 */

/** The first word of a person's name, as a card shows it. */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] || displayName
}

/**
 * The author of a turn, only when it is a person other than the reader. Null
 * when the turn is the host's own work (no author), when the reader is its
 * author, and when the host has not yet said who the reader is: as on desktop,
 * a missing name never makes a card or a turn someone else's.
 */
export function otherAuthor(author: User | null | undefined, self: UserId | null): User | null {
  if (!author || !self || sameUser(author.id, self)) return null
  return author
}

/** The person that a permission or question card waits on, when the reader cannot answer it. */
export function requestWaitsOn(request: { turnAuthor?: User }, self: UserId | null): User | null {
  return otherAuthor(request.turnAuthor, self)
}

/** The line on a card that another person must answer. */
export function waitingForLabel(author: User): string {
  return `Waiting for ${firstName(author.displayName)}`
}

/** The button that tells the author that the reader waits on their card. */
export function remindLabel(author: User): string {
  return `Remind ${firstName(author.displayName)}`
}

/**
 * The composer's text while another person's turn runs. The host does not put
 * the message into that turn: it queues it and runs it after, on the reader's
 * own login. Null for the reader's own turn, which keeps the steer wording.
 */
export function queueAfterTurnPlaceholder(turnAuthor: User | null): string | null {
  return turnAuthor ? `Send to queue after ${firstName(turnAuthor.displayName)}'s turn` : null
}
