const GROUP_PRIORITY = {
  question: 0,
  approval: 1,
  plan: 2,
  action: 3,
  limit: 4,
  error: 5,
  woke: 6,
  finished: 7,
  running: 8,
  starting: 9,
  background: 10,
}

export type SessionGroupStatus = keyof typeof GROUP_PRIORITY

export function urgentGroupStatus(current: SessionGroupStatus | null, next: SessionGroupStatus | null): SessionGroupStatus | null {
  return next && (!current || GROUP_PRIORITY[next] < GROUP_PRIORITY[current]) ? next : current
}
