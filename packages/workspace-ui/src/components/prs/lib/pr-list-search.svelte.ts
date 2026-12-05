import { withMenuQualifiers, type PrMenuQualifiers } from '@solus/client-core/pr-host-query'
import { hostSearchQuery, parsePrSearchQuery } from './pr-search-query'

const SEARCH_DEBOUNCE_MS = 250

export class PrListSearch {
  private sent = $state('')

  readonly typed = $derived.by(() => parsePrSearchQuery(this.query()))
  readonly typedHostQuery = $derived.by(() => hostSearchQuery(withMenuQualifiers(this.typed, this.menu())))
  readonly hostQuery = $derived.by(() => hostSearchQuery(withMenuQualifiers(parsePrSearchQuery(this.sent), this.menu())))

  constructor(
    private readonly query: () => string,
    private readonly menu: () => PrMenuQualifiers,
  ) {
    this.sent = query()
    $effect(() => {
      const typed = this.query()
      if (!typed.trim()) {
        this.sent = ''
        return
      }
      const timer = setTimeout(() => (this.sent = typed), SEARCH_DEBOUNCE_MS)
      return () => clearTimeout(timer)
    })
  }
}
