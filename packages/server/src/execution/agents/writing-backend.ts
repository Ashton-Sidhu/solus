import { AGENT_BIN, type TextGenerationModelSelection } from '@solus/contracts/types'
import { DEFAULT_TEXT_GENERATION_MODELS } from '@solus/contracts/settings'
import { findOnPath, getCliPath } from '../../cli-env'
import { createLogger } from '../../logger'
import { hostPolicies } from '../../host/policy/host-policy-store'
import { providerLoginConnected } from '../seats/seat-login'
import { SeatRequiredError, type SeatResolver, type TurnSeat } from '../seats/seat-manager'
import { codexWritingModel } from './codex/listed-models'
import { antigravityWritingLoadsProfileMcp } from './acp/antigravity'

const log = createLogger('main', 'writing-backend')

export type WritingProvider = keyof typeof DEFAULT_TEXT_GENERATION_MODELS

export interface WritingBackend {
  provider: WritingProvider
  model: string
  seat?: TurnSeat
  organizationId: string
}

export async function writingBackendFor(
  selection: TextGenerationModelSelection,
  seatFor: SeatResolver | undefined,
  organizationId: string,
): Promise<WritingBackend | null> {
  const work = hostPolicies().forWork(organizationId)
  const providers = Object.keys(DEFAULT_TEXT_GENERATION_MODELS) as WritingProvider[]
  const selected = providers.find((provider) => provider === selection.provider)
  const candidates: { provider: WritingProvider; model: string }[] = [
    ...(selected ? [{ provider: selected, model: selection.model }] : []),
    ...providers
      .filter((provider) => provider !== selected)
      .map((provider) => ({ provider, model: DEFAULT_TEXT_GENERATION_MODELS[provider] })),
  ]
  let signedOut: WritingBackend | null = null
  let withProfileMcp: WritingBackend | null = null
  for (const { provider, model } of candidates) {
    if (work.modelDenial(provider, model)) continue
    const bin = AGENT_BIN[provider]
    if (!bin || !findOnPath(bin, getCliPath())) continue
    let seat: TurnSeat | null | undefined
    try {
      seat = await seatFor?.(provider)
    } catch (error) {
      if (error instanceof SeatRequiredError) continue
      throw error
    }
    const candidate = await candidateBackend(provider, model, seat ?? undefined, organizationId)
    if (!candidate.signedIn) {
      signedOut ??= candidate.backend
      continue
    }
    if (provider !== 'antigravity' || !antigravityWritingLoadsProfileMcp(seat ?? undefined)) return candidate.backend
    withProfileMcp ??= candidate.backend
  }
  if (withProfileMcp) {
    log.info('writing_backend_loads_profile_mcp', { provider: withProfileMcp.provider })
    return withProfileMcp
  }
  if (signedOut) return signedOut
  log.warn('writing_backend_unavailable', { provider: selection.provider })
  return null
}

async function candidateBackend(provider: WritingProvider, model: string, seat: TurnSeat | undefined, organizationId: string): Promise<{ backend: WritingBackend; signedIn: boolean }> {
  if (seat && seat.seat.kind !== 'host-login') return { backend: { provider, model, seat, organizationId }, signedIn: true }
  const hostModel = provider === 'codex' ? codexWritingModel(model) : model
  const backend: WritingBackend = seat ? { provider, model: hostModel, seat, organizationId } : { provider, model: hostModel, organizationId }
  return { backend, signedIn: !!seat?.envToken || await providerLoginConnected(provider, null) }
}
