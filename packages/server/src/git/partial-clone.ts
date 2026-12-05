import { runAsync } from './exec'

export const PARTIAL_CLONE_ARGS = ['--filter=blob:none'] as const

export async function ensureFullHistory(checkoutPath: string): Promise<void> {
  if (await runAsync('git', ['rev-parse', '--is-shallow-repository'], checkoutPath) !== 'true') return
  try {
    await runAsync('git', ['fetch', '--unshallow', ...PARTIAL_CLONE_ARGS, 'origin'], checkoutPath, { timeout: 10 * 60_000 })
  } catch (error) {
    throw new Error(`Could not fetch the full history of this checkout. Try again. ${error instanceof Error ? error.message : String(error)}`)
  }
}
