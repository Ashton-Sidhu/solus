import { relativeTime } from '../../../../lib/relative-time'

export const exactTime = (iso: string): string => new Date(iso).toLocaleString()

export const timeAgo = (iso: string): string => relativeTime(Date.parse(iso))
