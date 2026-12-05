import { AGENT_BIN, type TextGenerationModelSelection } from '@solus/contracts/types'
import { DEFAULT_TEXT_GENERATION_MODELS } from '@solus/contracts/settings'
import { findOnPath, getCliPath } from '../../cli-env'
import { createLogger } from '../../logger'
import { hostPolicies } from '../../host/policy/host-policy-store'
import { providerLoginConnected } from '../seats/seat-login'
import { SeatRequiredError, type SeatResolver, type TurnSeat } from '../seats/seat-manager'
import { codexWritingModel } from './codex/listed-models'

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
    if (seat && seat.seat.kind !== 'host-login') return { provider, model, seat, organizationId }
    const hostModel = provider === 'codex' ? codexWritingModel(model) : model
    const hostBackend: WritingBackend = seat ? { provider, model: hostModel, seat, organizationId } : { provider, model: hostModel, organizationId }
    if (seat?.envToken || await providerLoginConnected(provider, null)) return hostBackend
    signedOut ??= hostBackend
  }
  if (signedOut) return signedOut
  log.warn('writing_backend_unavailable', { provider: selection.provider })
  return null
}
