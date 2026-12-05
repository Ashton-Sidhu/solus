export type HostAccountState =
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; accountId: string; displayName?: string; email?: string }
