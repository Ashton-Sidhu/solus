
import { z } from 'zod'
import type { UserId } from './user'
import type { SetupAgent } from './types'

export type Seat =
  | { kind: 'host-login' }
  | {
      kind: 'user'
      userId: UserId
      name?: string
    }

export const HOST_LOGIN_SEAT: Seat = { kind: 'host-login' }

export const googleApiKeySchema = z.string().regex(/^[A-Za-z0-9_.-]{10,512}$/)

export const seatProviderSchema = z.enum(['claude-code', 'codex', 'antigravity'])
export type SeatProvider = z.infer<typeof seatProviderSchema>

export const SEAT_PROVIDERS: readonly SeatProvider[] = seatProviderSchema.options

export const SETUP_AGENT_SEAT_PROVIDERS = { claude: 'claude-code', codex: 'codex', agy: 'antigravity' } as const satisfies Record<SetupAgent, SeatProvider>

export const seatStateSchema = z.enum(['none', 'connecting', 'connected', 'expired'])
export type SeatState = z.infer<typeof seatStateSchema>

export const seatStatusSchema = z.object({
  provider: seatProviderSchema,
  state: seatStateSchema,
  method: z.enum(['login', 'token']).optional(),
  usageCapable: z.boolean(),
  connectedAt: z.number().optional(),
  error: z.string().optional(),
  hostLogin: z.boolean().optional(),
  loginEndsAt: z.number().optional(),
  acceptsToken: z.boolean().optional(),
  providedByOrganization: z.boolean().optional(),
})
export type SeatStatus = z.infer<typeof seatStatusSchema>

export const seatProviderRequestSchema = z.object({ provider: seatProviderSchema }).strict()
export type SeatProviderRequest = z.infer<typeof seatProviderRequestSchema>

const gcpProjectSchema = z.string().trim().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, 'Enter a Google Cloud project id, such as my-project-123.')
const gcpLocationSchema = z.string().trim().regex(/^[a-z][a-z0-9-]{1,39}$/, 'Enter a Google Cloud location, such as us-central1 or global.')

export const antigravityBrowserSignInSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('oauth-personal') }).strict(),
  z.object({ method: z.literal('oauth-business'), gcpProject: gcpProjectSchema, gcpLocation: gcpLocationSchema }).strict(),
])
export type AntigravityBrowserSignIn = z.infer<typeof antigravityBrowserSignInSchema>

export const antigravityCredentialSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('gemini-api-key') }).strict(),
  z.object({ method: z.literal('agent-platform'), gcpProject: gcpProjectSchema, gcpLocation: gcpLocationSchema }).strict(),
])
export type AntigravityCredential = z.infer<typeof antigravityCredentialSchema>

export const seatConnectStartRequestSchema = z.object({
  provider: seatProviderSchema,
  antigravity: antigravityBrowserSignInSchema.optional(),
  browserOnHost: z.boolean().optional(),
}).strict()
export type SeatConnectStartRequest = z.infer<typeof seatConnectStartRequestSchema>

export const seatConnectStartResultSchema = z.object({
  verificationUrl: z.string().min(1),
  userCode: z.string().optional(),
  requiresCodeInput: z.boolean(),
  input: z.enum(['code', 'redirect-url']).optional(),
  finishesInBrowser: z.boolean().optional(),
})
export type SeatConnectStartResult = z.infer<typeof seatConnectStartResultSchema>

export const seatConnectCodeRequestSchema = z.object({
  provider: seatProviderSchema,
  code: z.string().min(1).max(4096),
}).strict()
export type SeatConnectCodeRequest = z.infer<typeof seatConnectCodeRequestSchema>

export const seatConnectTokenRequestSchema = z.object({
  provider: seatProviderSchema,
  token: z.string().min(1).max(65536),
  antigravity: antigravityCredentialSchema.optional(),
}).strict()
export type SeatConnectTokenRequest = z.infer<typeof seatConnectTokenRequestSchema>

export const seatRemoveRequestSchema = z.object({
  userId: z.string().min(1),
  provider: seatProviderSchema.optional(),
}).strict()
export type SeatRemoveRequest = z.infer<typeof seatRemoveRequestSchema>

export interface SeatChangedEvent {
  seat: Seat
  provider: SeatProvider
  state: SeatState
  error?: string
}

export const SEAT_REQUIRED_CODE = 'SEAT_REQUIRED'

export const SEAT_RENEW_WINDOW_MS = 10 * 24 * 60 * 60 * 1000

export function seatLoginEndsSoon(status: Pick<SeatStatus, 'state' | 'loginEndsAt'> | undefined, now: number): boolean {
  return status?.state === 'connected' && status.loginEndsAt !== undefined && status.loginEndsAt - now <= SEAT_RENEW_WINDOW_MS
}

export function formatSignInEnd(endsAt: number): string {
  return new Date(endsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
