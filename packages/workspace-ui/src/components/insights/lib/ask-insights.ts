import type { GeneratedQuery } from './insights-queries'

export async function askInsights(query: GeneratedQuery, openPage: () => void): Promise<void> {
  const { insightsStore } = await import('../insights.store.svelte')
  void insightsStore.runGenerated(query)
  openPage()
}
