export function isRawReviewSkill(command: { name: string }): boolean {
  return /^(?:[a-z0-9-]+:)?solus-review$/i.test(command.name)
}
