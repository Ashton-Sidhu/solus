const DAY_MS = 86_400_000


const formatters = new Map<string, Intl.DateTimeFormat>()
function formatterFor(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(options)
  let formatter = formatters.get(key)
  if (!formatter) formatters.set(key, formatter = new Intl.DateTimeFormat(undefined, options))
  return formatter
}

export function railTimeLines(timestamp: number, now = Date.now()): string[] {
  const date = new Date(timestamp)
  const lines: string[] = []
  if (now - timestamp >= DAY_MS) {
    if (now - timestamp < 7 * DAY_MS) {
      lines.push(formatterFor({ weekday: 'short' }).format(date))
    } else {
      lines.push(formatterFor({ month: 'short', day: 'numeric' }).format(date))
      if (date.getFullYear() !== new Date(now).getFullYear()) lines.push(String(date.getFullYear()))
    }
  }
  const parts = formatterFor({ hour: 'numeric', minute: '2-digit' }).formatToParts(date)
  const dayPeriod = parts.find((part) => part.type === 'dayPeriod')?.value
  lines.push(
    parts
      .filter((part) => part.type !== 'dayPeriod')
      .map((part) => part.value)
      .join('')
      .trim(),
  )
  if (dayPeriod) lines.push(dayPeriod)
  return lines
}

export function formatRailTitle(timestamp: number): string {
  return formatterFor({
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(timestamp)
}
