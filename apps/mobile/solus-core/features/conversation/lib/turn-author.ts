import { sameUser, type User, type UserId } from '@solus/contracts/user'


export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] || displayName
}

export function otherAuthor(author: User | null | undefined, self: UserId | null): User | null {
  if (!author || !self || sameUser(author.id, self)) return null
  return author
}

export function requestWaitsOn(request: { turnAuthor?: User }, self: UserId | null): User | null {
  return otherAuthor(request.turnAuthor, self)
}

export function waitingForLabel(author: User): string {
  return `Waiting for ${firstName(author.displayName)}`
}

export function remindLabel(author: User): string {
  return `Remind ${firstName(author.displayName)}`
}

export function queueAfterTurnPlaceholder(turnAuthor: User | null): string | null {
  return turnAuthor ? `Send to queue after ${firstName(turnAuthor.displayName)}'s turn` : null
}
