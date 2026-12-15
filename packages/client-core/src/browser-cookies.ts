import type {
  BrowserCookieImportResult,
  BrowserCookieSource,
  BrowserCookieSourceScan,
} from "@solus/contracts/browser-types"

export function cookieCount(count: number): string {
  return `${count.toLocaleString()} cookie${count === 1 ? "" : "s"}`
}

export function sourceDetail(source: BrowserCookieSource, now = Date.now()): string {
  if (source.unavailable) return source.unavailable
  if (source.importable === 0) return "Nothing to import"
  const cookies = cookieCount(source.importable)
  if (source.lastUsedAt === undefined) return cookies
  const days = Math.floor((now - source.lastUsedAt) / 86_400_000)
  if (days <= 0) return `${cookies} · used today`
  if (days === 1) return `${cookies} · used yesterday`
  if (days < 30) return `${cookies} · used ${days} days ago`
  return `${cookies} · used 30+ days ago`
}

export type AccessStep = "idle" | "requested" | "rechecked"

export function blockedSourceDetail(source: BrowserCookieSource, step: AccessStep): string {
  if (step === "requested") return "Allow Solus in the settings that opened, then check again."
  if (step === "rechecked") return "Still blocked. Restart Solus after allowing it, then check again."
  return source.unavailable ?? "Not available on this host."
}

export interface CookieSourceGroups {
  available: BrowserCookieSource[]
  blocked: BrowserCookieSource[]
}

export function partitionSources(sources: BrowserCookieSource[]): CookieSourceGroups {
  return {
    available: sources.filter((source) => !source.unavailable),
    blocked: sources.filter((source) => !!source.unavailable),
  }
}

export function offersCookieImport(scan: BrowserCookieSourceScan): boolean {
  return scan.supported && scan.sources.some((source) => !source.unavailable && source.importable > 0)
}

export interface ImportSummary {
  imported: number
  headline: string
  detail: string | null
}

export function importSummary(result: BrowserCookieImportResult): ImportSummary {
  const parts: string[] = []
  if (result.skipped.expired) parts.push(`${result.skipped.expired} expired`)
  if (result.skipped.partitioned) parts.push(`${result.skipped.partitioned} partitioned`)
  if (result.skipped.container) parts.push(`${result.skipped.container} in containers`)
  if (result.skipped.encrypted) parts.push(`${result.skipped.encrypted} the host could not decrypt`)
  if (result.skipped.unsupported) parts.push(`${result.skipped.unsupported} unsupported`)
  if (result.failed) parts.push(`${result.failed} refused by the browser`)
  return {
    imported: result.imported,
    headline: result.imported === 0 ? "No cookies imported" : `${cookieCount(result.imported)} imported`,
    detail: parts.length ? `Skipped ${parts.join(", ")}.` : null,
  }
}
