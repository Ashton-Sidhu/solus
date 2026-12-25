const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

export function timelineTime(date: number, now?: number): string {
  if (now && new Date(date).toDateString() !== new Date(now).toDateString()) return shortDate.format(date)
  return clock.format(date)
}

export function timelineDay(date: number, now: number) {
  const day = new Date(date)
  const key = day.toDateString()
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const label = key === new Date(now).toDateString() ? 'Today' : key === yesterday.toDateString() ? 'Yesterday' : fullDate.format(day)
  const description = label === 'Today' || label === 'Yesterday' ? fullDate.format(day)
    : day.getFullYear() !== new Date(now).getFullYear() ? String(day.getFullYear()) : ''
  return { key, label, description }
}
