import { z } from 'zod'
import { BUNDLED_SOLUS_CATALOG } from '@solus/contracts/integration-catalog'
import { probeMcpServer } from '@solus/server/integrations/probe'

const FEED_URL = 'https://integrations.sh/api.json'
const feedSchema = z.object({ data: z.array(z.object({ connectUrl: z.string().nullish() }).loose()) }).loose()

async function feedUrls(): Promise<Set<string>> {
  try {
    const response = await fetch(FEED_URL, { signal: AbortSignal.timeout(30_000) })
    const feed = feedSchema.parse(await response.json())
    return new Set(feed.data.flatMap((item) => (item.connectUrl ? [item.connectUrl] : [])))
  } catch {
    console.warn('The integrations.sh feed could not be read; the upstream check is skipped.')
    return new Set()
  }
}

const listedUpstream = await feedUrls()
let failures = 0
for (const entry of BUNDLED_SOLUS_CATALOG.entries) {
  const probe = await probeMcpServer(entry.url)
  const answered = probe.outcome !== 'undetermined'
  if (!answered) failures++
  const upstream = listedUpstream.has(entry.url) ? ' — integrations.sh now lists it; delete this entry' : ''
  console.log(`${answered ? 'ok  ' : 'FAIL'} ${entry.id}: ${probe.outcome}${probe.outcome === 'undetermined' ? ` (${probe.reason})` : ''}${upstream}`)
}
process.exit(failures ? 1 : 0)
