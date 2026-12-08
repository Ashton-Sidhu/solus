import type { PostHog } from 'posthog-node'
import { getInstallationId } from './admission/auth'
import { getHostConfig } from './host/settings'
import { createLogger } from './logger'
import type { ServerEventMap } from '@solus/contracts/analytics-events'
import { TELEMETRY_SHUTDOWN_TIMEOUT_MS } from './execution/observability/telemetry-shutdown'

const log = createLogger('main', 'analytics')

let client: PostHog | null = null
let clientPromise: Promise<PostHog | null> | null = null

function getClient(): Promise<PostHog | null> {
  const apiKey = process.env.SOLUS_POSTHOG_KEY
  if (!apiKey) return Promise.resolve(null)
  if (client) return Promise.resolve(client)
  clientPromise ??= import('posthog-node').then(({ PostHog: PostHogClient }) => {
    client = new PostHogClient(apiKey, {
      host: 'https://us.i.posthog.com',
      flushAt: 5,
      flushInterval: 5_000,
    })
    log.info('analytics_initialized', {})
    return client
  }).catch((error) => {
    clientPromise = null
    log.warn('analytics_init_failed', { error: error instanceof Error ? error.message : String(error) })
    return null
  })
  return clientPromise
}

export function captureServerEvent<E extends keyof ServerEventMap>(event: E, props: ServerEventMap[E]): void {
  if (!process.env.SOLUS_POSTHOG_KEY) return
  if (!getHostConfig().config.analyticsEnabled) return

  const distinctId = getInstallationId()
  void getClient().then((posthog) => {
    if (!posthog) return
    posthog.capture({
      distinctId,
      event,
      properties: props,
    })
  })
}

export async function shutdownAnalytics(): Promise<void> {
  const active = client ?? (clientPromise ? await clientPromise : null)
  if (!active) return

  let timeout: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      active.shutdown(),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, TELEMETRY_SHUTDOWN_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
    log.info('analytics_shutdown', {})
  }
}
