import { z } from 'zod'
import type { UsageData } from '@solus/contracts/types'

export interface TokenPrices {
  input: number
  cachedInput: number
  cacheWrite: number
  output: number
}

const tokenPricesSchema = z.object({ input: z.number(), cachedInput: z.number(), cacheWrite: z.number(), output: z.number() })

export const modelTokenPricingSchema = z.object({
  standard: tokenPricesSchema,
  longContext: z.array(tokenPricesSchema.extend({ thresholdTokens: z.number() })),
})
export type ModelTokenPricing = z.infer<typeof modelTokenPricingSchema>

const FIRST_PARTY_PREFIXES = ['openai/', 'gemini/', 'anthropic/'] as const

const liteLlmDocumentSchema = z.string().transform((text, context) => {
  try {
    return z.record(z.string(), z.json()).parse(JSON.parse(text))
  } catch {
    context.addIssue({ code: 'custom', message: 'The price list is not a JSON object.' })
    return z.NEVER
  }
})
const priceSchema = z.number().finite().nonnegative()
const priceFieldsSchema = z.record(z.string(), z.json()).transform((entry) => {
  const fields = new Map<string, number>()
  for (const [name, value] of Object.entries(entry)) {
    const price = priceSchema.safeParse(value)
    if (price.success) fields.set(name, price.data)
  }
  return fields
})
const LONG_CONTEXT_INPUT = /^input_cost_per_token_above_(\d{1,7})k_tokens$/

function pricesOf(fields: Map<string, number>, suffix: string, standard?: TokenPrices): TokenPrices | null {
  const input = fields.get(`input_cost_per_token${suffix}`)
  const output = fields.get(`output_cost_per_token${suffix}`) ?? standard?.output
  if (input === undefined || output === undefined) return null
  const scaled = (rate: keyof TokenPrices) => standard && standard.input > 0 ? standard[rate] / standard.input * input : input
  return {
    input,
    output,
    cachedInput: fields.get(`cache_read_input_token_cost${suffix}`) ?? scaled('cachedInput'),
    cacheWrite: fields.get(`cache_creation_input_token_cost${suffix}`) ?? scaled('cacheWrite'),
  }
}

function pricingOf(fields: Map<string, number>): ModelTokenPricing | null {
  const standard = pricesOf(fields, '')
  if (!standard) return null
  const longContext: ModelTokenPricing['longContext'] = []
  for (const name of fields.keys()) {
    const threshold = LONG_CONTEXT_INPUT.exec(name)?.[1]
    const prices = threshold ? pricesOf(fields, `_above_${threshold}k_tokens`, standard) : null
    if (prices) longContext.push({ ...prices, thresholdTokens: Number(threshold) * 1_000 })
  }
  longContext.sort((a, b) => b.thresholdTokens - a.thresholdTokens)
  return { standard, longContext }
}

const aliasSchema = z.object({ alias_of: z.string().trim().toLowerCase().min(1) })

function firstPartyName(key: string): boolean {
  return !key.includes('/') || FIRST_PARTY_PREFIXES.some((prefix) => key.startsWith(prefix))
}

function priceKeys(key: string): string[] {
  const prefix = FIRST_PARTY_PREFIXES.find((candidate) => key.startsWith(candidate))
  if (prefix) return [key, key.slice(prefix.length)]
  if (key.includes('/')) return [key]
  return [key, ...FIRST_PARTY_PREFIXES.map((candidate) => `${candidate}${key}`)]
}

function aliasPricing(alias: string, prices: ReadonlyMap<string, ModelTokenPricing>, aliases: ReadonlyMap<string, string>): ModelTokenPricing | null {
  const seen = new Set<string>()
  let name: string | undefined = alias
  while (name !== undefined && !seen.has(name)) {
    seen.add(name)
    const target = aliases.get(name)
    if (target === undefined) return null
    const keys = priceKeys(target)
    const priced = keys.find((key) => prices.has(key))
    if (priced !== undefined) return prices.get(priced) ?? null
    name = keys.find((key) => aliases.has(key))
  }
  return null
}

export function parseLiteLlmPrices(text: string): Map<string, ModelTokenPricing> {
  const prices = new Map<string, ModelTokenPricing>()
  const aliases = new Map<string, string>()
  const entries = liteLlmDocumentSchema.safeParse(text)
  if (!entries.success) return prices
  for (const [name, entry] of Object.entries(entries.data)) {
    const key = name.trim().toLowerCase()
    if (!firstPartyName(key)) continue
    const fields = priceFieldsSchema.safeParse(entry)
    const pricing = fields.success ? pricingOf(fields.data) : null
    if (pricing) {
      if (!prices.has(key) || name === key) prices.set(key, pricing)
      continue
    }
    const alias = aliasSchema.safeParse(entry)
    if (alias.success && (!aliases.has(key) || name === key)) aliases.set(key, alias.data.alias_of)
  }
  const resolved = new Map<string, ModelTokenPricing>()
  for (const alias of aliases.keys()) {
    if (prices.has(alias)) continue
    const pricing = aliasPricing(alias, prices, aliases)
    if (pricing) resolved.set(alias, pricing)
  }
  for (const [alias, pricing] of resolved) prices.set(alias, pricing)
  return prices
}

let modelPrices: ReadonlyMap<string, ModelTokenPricing> = new Map()

export function replaceModelPrices(prices: ReadonlyMap<string, ModelTokenPricing>): void {
  modelPrices = prices
}

export function modelPricing(model: string): ModelTokenPricing | null {
  const key = model.trim().toLowerCase()
  if (!key) return null
  for (const candidate of priceKeys(key)) {
    const pricing = modelPrices.get(candidate)
    if (pricing) return pricing
  }
  return null
}

const ANTIGRAVITY_VARIANT = /-(?:extra-low|low|medium|high|tiered|control|thinking|agent|orchestrator|trial|n|r)$/
const ANTIGRAVITY_RATE_MODELS = new Map([
  ['gemini-3.7-flash-safety-le', 'gemini-3.7-flash'],
  ['gemini-pro-orchestrator-neon', 'gemini-4-neon'],
  ['gemini-pro-orchestrator-argon', 'gemini-4-argon'],
  ['gemini-pro-orchestrator-g1-pro', 'gemini-4-argon'],
  ['gemini-pro-orchestrator', 'gemini-4-carbon'],
])

export function antigravityRateModel(model: string): string {
  const name = model.trim().toLowerCase().replace(/\s*\(([^)]*)\)\s*$/, '-$1').replace(/\s+/g, '-')
  if (/^gemini-3-flash-(?:agent(?:-[ab])?|[ab])$/.test(name)) return 'gemini-3.5-flash'
  const named = ANTIGRAVITY_RATE_MODELS.get(name)
  if (named) return named
  const base = name.replace(ANTIGRAVITY_VARIANT, '')
  return base === 'gemini-3-flash' ? 'gemini-3-flash-preview' : base
}

function tokenCount(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0
}

export function modelTokenCostUsd(model: string, usage: UsageData, requestInputTokens?: number): number | undefined {
  const pricing = modelPricing(model)
  if (!pricing) return undefined
  const input = tokenCount(usage.inputTokens)
  const cachedInput = tokenCount(usage.cacheReadTokens)
  const cacheWrite = tokenCount(usage.cacheCreationTokens)
  const output = tokenCount(usage.outputTokens)
  if (input + cachedInput + cacheWrite + output === 0) return undefined
  const prices = (requestInputTokens !== undefined && pricing.longContext.find((tier) => requestInputTokens > tier.thresholdTokens)) || pricing.standard
  return input * prices.input + cachedInput * prices.cachedInput + cacheWrite * prices.cacheWrite + output * prices.output
}
