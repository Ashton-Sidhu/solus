import { shareRoleLabel } from "@solus/client-core/notifications/presentation";
import type { SessionRecord } from "@solus/contracts/types";

export function isSharedWithReader(record: Pick<SessionRecord, "role">): boolean {
  return record.role !== undefined && record.role !== "owner" && record.role !== "none";
}

export function sharedRoleLabel(record: Pick<SessionRecord, "role">): string | null {
  const role = record.role;
  if (role === undefined || role === "owner" || role === "none") return null;
  return shareRoleLabel(role);
}

export function sharedNoticeMessage(record: Pick<SessionRecord, "role">, title: string): string {
  const role = sharedRoleLabel(record);
  return `Shared with you: ${title}${role ? ` · ${role}` : ""}`;
}

export class ShareArrivals {
  private readonly marks = new Map<string, number>();

  take(hostId: string, records: readonly SessionRecord[]): SessionRecord[] {
    const granted = records.filter(
      (record): record is SessionRecord & { grantedAt: number } =>
        record.grantedAt !== undefined && isSharedWithReader(record),
    );
    const newest = granted.reduce((max, record) => Math.max(max, record.grantedAt), 0);
    const mark = this.marks.get(hostId);
    this.marks.set(hostId, Math.max(mark ?? 0, newest));
    if (mark === undefined) return [];
    return granted
      .filter((record) => record.grantedAt > mark)
      .sort((left, right) => right.grantedAt - left.grantedAt);
  }

  forget(hostId: string): void {
    this.marks.delete(hostId);
  }
}
