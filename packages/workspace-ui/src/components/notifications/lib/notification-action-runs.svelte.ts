import { SvelteMap } from "svelte/reactivity";
import { serverConnections } from "@solus/client-core/server-connections";
import { hubRowKey, type HubRow } from "@solus/client-core/notifications/merge";
import type { NotificationAction } from "@solus/client-core/notifications/subjects/subject-module";
import { notificationHubStore } from "../../../contexts";

export class NotificationActionRuns {
  private readonly running = new SvelteMap<string, string>();
  private readonly failures = new SvelteMap<string, string>();

  runningOn(rowKey: string): string | null {
    return this.running.get(rowKey) ?? null;
  }

  failureOn(rowKey: string): string | null {
    return this.failures.get(rowKey) ?? null;
  }

  forgetFailure(rowKey: string): void {
    this.failures.delete(rowKey);
  }

  async run(row: HubRow, action: NotificationAction, text: string): Promise<string | null> {
    const rowKey = hubRowKey(row);
    const serverId = notificationHubStore.sources.get(row.sourceId)?.source.serverId;
    if (!serverId || this.running.has(rowKey)) return null;
    this.running.set(rowKey, action.id);
    this.failures.delete(rowKey);
    try {
      await action.run(serverConnections.apiFor(serverId), text);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.failures.set(rowKey, message);
      return message;
    } finally {
      this.running.delete(rowKey);
      void notificationHubStore.refresh(row.sourceId);
    }
  }
}
