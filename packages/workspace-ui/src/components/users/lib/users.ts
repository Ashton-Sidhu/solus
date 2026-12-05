import { PRESENCE_COLOR_COUNT } from '@solus/contracts/presence'
import type { User } from '@solus/contracts/user'


export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] || displayName
}

export function chipName(user: User, short: boolean): string {
  return short ? firstName(user.displayName) : user.displayName
}

const PRESENCE_HUES = [25, 70, 120, 165, 205, 250, 295, 340] as const

export interface PresenceTint {
  color: string
  fill: string
  ink: string
}

export function presenceTint(colorIndex: number): PresenceTint {
  const hue = PRESENCE_HUES[((colorIndex % PRESENCE_COLOR_COUNT) + PRESENCE_COLOR_COUNT) % PRESENCE_COLOR_COUNT]
  const color = `oklch(0.66 0.15 ${hue})`
  return {
    color,
    fill: `color-mix(in oklch, ${color} 26%, transparent)`,
    ink: `color-mix(in oklch, ${color} 70%, var(--foreground))`,
  }
}
