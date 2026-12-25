const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

export function timelineTime(date: number, now?: number): string {
  if (now && new Date(date).toDateString() !== new Date(now).toDateString()) return shortDate.format(date)
  return clock.format(date)
}
