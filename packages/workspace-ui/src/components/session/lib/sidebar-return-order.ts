import { impliedOrderKey } from './sidebar-order-keys'
import { isInWorkingSection, type SidebarSession } from './sidebar-rows'

export class SidebarReturnOrder {
  private returnedAtByRowId = new Map<string, number>()
  private orderKeyByRowId = new Map<string, string | null>()
  private workingRowIds: Set<string> | null = null

  observe(rows: readonly SidebarSession[], now: number, orderKeyOf: (row: SidebarSession) => string | null): void {
    const working = new Set<string>()
    const present = new Set<string>()
    for (const row of rows) {
      present.add(row.id)
      if (isInWorkingSection(row)) working.add(row.id)
      const orderKey = orderKeyOf(row)
      if (this.orderKeyByRowId.has(row.id) && this.orderKeyByRowId.get(row.id) !== orderKey) this.returnedAtByRowId.delete(row.id)
      this.orderKeyByRowId.set(row.id, orderKey)
    }
    for (const rowId of this.returnedAtByRowId.keys()) {
      if (!present.has(rowId)) this.returnedAtByRowId.delete(rowId)
    }
    for (const rowId of this.orderKeyByRowId.keys()) {
      if (!present.has(rowId)) this.orderKeyByRowId.delete(rowId)
    }
    for (const rowId of this.workingRowIds ?? []) {
      if (present.has(rowId) && !working.has(rowId)) this.returnedAtByRowId.set(rowId, now)
    }
    this.workingRowIds = working
  }

  sortKey(row: SidebarSession, orderKey: string | null): string {
    const returnedAt = this.returnedAtByRowId.get(row.id)
    if (returnedAt !== undefined) return impliedOrderKey(Math.max(row.createdAt, returnedAt))
    return orderKey ?? impliedOrderKey(row.createdAt)
  }
}
