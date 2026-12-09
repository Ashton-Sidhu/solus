export type AccessRevocation =
  | { kind: 'membership-ended'; userId: string; organizationId: string }
  | { kind: 'user-deleted'; userId: string }
  | { kind: 'device-signed-out'; userId: string; grantId: string }
