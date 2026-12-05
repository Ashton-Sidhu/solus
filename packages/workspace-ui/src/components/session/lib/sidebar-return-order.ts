import { isInWorkingSection, type SidebarSession } from './sidebar-rows'

export class SidebarReturnOrder {
  private returnedAtByRowId = new Map<string, number>()
  private workingRowIds: Set<string> | null = null

  observe(rows: readonly SidebarSession[], now: number): void {
    const working = new Set<string>()
    const present = new Set<string>()
    for (const row of rows) {
      present.add(row.id)
      if (isInWorkingSection(row)) working.add(row.id)
    }
    for (const rowId of this.returnedAtByRowId.keys()) {
      if (!present.has(rowId)) this.returnedAtByRowId.delete(rowId)
    }
    for (const rowId of this.workingRowIds ?? []) {
      if (present.has(rowId) && !working.has(rowId)) this.returnedAtByRowId.set(rowId, now)
    }
    this.workingRowIds = working
  }

  returnedAt(row: SidebarSession): number {
    return Math.max(row.createdAt, this.returnedAtByRowId.get(row.id) ?? 0)
  }
}
