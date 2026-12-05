import type { PlanHeading } from "../headings"

export const OUTLINE_LONG_MIN = 16

export interface OutlineRow {
  heading: PlanHeading
  index: number
  isSection: boolean
}

export function outlineRows(headings: PlanHeading[], query: string): OutlineRow[] {
  const needle = query.trim().toLowerCase()
  const topLevel = headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 0
  return headings.flatMap((heading, index) =>
    needle && !heading.text.toLowerCase().includes(needle)
      ? []
      : [{ heading, index, isSection: !needle && heading.level === topLevel }],
  )
}
