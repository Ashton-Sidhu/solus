import { CircleAlert as CircleAlertIcon, CircleMinus as CircleMinusIcon } from '@lucide/svelte'
import type { CheckItem } from '@solus/contracts/checks-types'
import {
  CheckCircleFillIcon,
  DotFillIcon,
  SkipFillIcon,
  XCircleFillIcon,
} from '../../ui/octicons'
import { isFailing, type ChecksDisplayState } from './checks'

export type ChecksIcon = typeof CircleMinusIcon

export const CHECKS_ICON = {
  passing: CheckCircleFillIcon,
  failing: XCircleFillIcon,
  pending: DotFillIcon,
  unavailable: CircleAlertIcon,
  none: CircleMinusIcon,
} satisfies Record<ChecksDisplayState, ChecksIcon>

export function checkItemIcon(item: CheckItem): ChecksIcon {
  if (item.inFlight) return DotFillIcon
  if (item.conclusion === 'skipped') return SkipFillIcon
  if (isFailing(item)) return XCircleFillIcon
  if (item.conclusion === 'success' || item.conclusion === 'neutral') return CheckCircleFillIcon
  return CircleMinusIcon
}
