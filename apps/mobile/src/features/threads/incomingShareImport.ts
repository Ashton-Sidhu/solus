import { Listeners } from "@solus-mobile/lib/listeners";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import type { ComposerDraft } from "./composer-drafts";
import type {
  IncomingShareDestination,
  IncomingShareDraft,
  selectIncomingShareAttachmentsForServer,
} from "../sharing/incoming-share-model";

export type ShareImportPhase =
  | "idle"
  | "reserving"
  | "attaching"
  | "consuming"
  | "done"
  | "failed"
  | "cancelling"
  | "cancelled";

export type ShareImportEvent =
  | "start"
  | "reserved"
  | "attached"
  | "consumed"
  | "failed"
  | "cancel"
  | "cancelFailed"
  | "cancelled";

const TRANSITIONS: Readonly<
  Record<ShareImportPhase, Partial<Record<ShareImportEvent, ShareImportPhase>>>
> = {
  idle: { start: "reserving" },
  reserving: { reserved: "attaching", failed: "failed" },
  attaching: { attached: "consuming", failed: "failed" },
  consuming: { consumed: "done", failed: "failed" },
  done: {},
  failed: { start: "reserving", cancel: "cancelling" },
  cancelling: { cancelled: "cancelled", cancelFailed: "failed" },
  cancelled: {},
};

export function transitionShareImport(
  phase: ShareImportPhase,
  event: ShareImportEvent,
): ShareImportPhase {
  return TRANSITIONS[phase][event] ?? phase;
}

function isShareImportInFlight(phase: ShareImportPhase): boolean {
  return phase === "reserving" || phase === "attaching" || phase === "consuming";
}

export interface ShareImportTarget {
  readonly flowKey: string;
  readonly routeKey: string;
  readonly draftKey: string;
  readonly accountScope?: string;
  readonly destination: IncomingShareDestination;
  readonly shareId: string;
}

export interface ShareImportDeps {
  readonly isCurrent?: (target: ShareImportTarget) => boolean;
  readonly getShare: (shareId: string) => IncomingShareDraft | null;
  readonly reserve: (shareId: string, destination: IncomingShareDestination) => Promise<void>;
  readonly release: (shareId: string, destination: IncomingShareDestination) => Promise<void>;
  readonly consume: (shareId: string) => Promise<void>;
  readonly readDraft: (draftKey: string) => ComposerDraft;
  readonly undoMerge: (
    draftKey: string,
    snapshot: ComposerDraft,
    merged: ComposerDraft,
  ) => void;
  readonly mergeIntoDraft: (
    draftKey: string,
    content: {
      readonly text: string;
      readonly attachments: ReadonlyArray<DraftComposerAttachment>;
      readonly sourceShareId: string;
    },
  ) => { readonly skippedAttachmentCount: number };
  readonly selectAttachments: (
    share: IncomingShareDraft,
    environmentId: string,
  ) => ReturnType<typeof selectIncomingShareAttachmentsForServer>;
  readonly releaseUnusedAttachments: (attachments: ReadonlyArray<DraftComposerAttachment>) => void;
  readonly onWarnings: (warnings: ReadonlyArray<string>) => void;
  readonly onImportFailure: (target: ShareImportTarget, error: unknown) => void;
  readonly onCancelFailure: (target: ShareImportTarget, error: unknown) => void;
  readonly leave: (target: ShareImportTarget) => void;
}

interface Entry {
  readonly target: ShareImportTarget;
  phase: ShareImportPhase;
  readonly controller: AbortController;
  detached: boolean;
  run: Promise<void>;
  backup: ComposerDraft | null;
  merged: ComposerDraft | null;
  reservedFor: IncomingShareDestination | null;
  consumed: boolean;
  needsRestore: boolean;
}

export function shareImportKey(target: ShareImportTarget): string {
  return JSON.stringify([
    target.flowKey,
    target.routeKey,
    target.draftKey,
    target.accountScope,
    target.destination.environmentId,
    target.destination.projectId,
    target.shareId,
  ]);
}

export class IncomingShareImports {
  readonly changes = new Listeners();
  private readonly entries = new Map<string, Entry>();
  private readonly running = new Map<string, number>();

  constructor(private readonly deps: ShareImportDeps) {}

  phaseOf(target: ShareImportTarget): ShareImportPhase {
    return this.entries.get(shareImportKey(target))?.phase ?? "idle";
  }

  isRunning(flowKey: string): boolean {
    return this.running.has(flowKey);
  }

  start(target: ShareImportTarget): void {
    const key = shareImportKey(target);
    if (this.entries.has(key)) return;
    for (const [otherKey, other] of this.entries) {
      if (other.target.flowKey === target.flowKey && isShareImportInFlight(other.phase)) {
        this.abandon(otherKey, other);
      }
    }
    const entry: Entry = {
      target,
      phase: "idle",
      controller: new AbortController(),
      detached: false,
      run: Promise.resolve(),
      backup: null,
      merged: null,
      reservedFor: null,
      consumed: false,
      needsRestore: false,
    };
    this.entries.set(key, entry);
    this.begin(key, entry);
  }

  retry(target: ShareImportTarget): void {
    const key = shareImportKey(target);
    const entry = this.entries.get(key);
    if (!entry || entry.phase !== "failed") return;
    this.begin(key, entry);
  }

  async cancel(target: ShareImportTarget): Promise<void> {
    const key = shareImportKey(target);
    const entry = this.entries.get(key);
    if (!entry || entry.phase !== "failed") return;
    const { draftKey, shareId } = entry.target;
    this.advance(entry, "cancel");
    try {
      if (entry.needsRestore && entry.backup) {
        const merged = entry.merged ?? entry.backup;
        this.deps.undoMerge(draftKey, entry.backup, merged);
        entry.needsRestore = false;
        if (entry.consumed) this.deps.releaseUnusedAttachments(merged.attachments);
      }
      if (entry.reservedFor) {
        await this.deps.release(shareId, entry.reservedFor);
        entry.reservedFor = null;
      }
      this.advance(entry, "cancelled");
      if (entry.detached) this.settle(key, entry);
      else this.deps.leave(entry.target);
    } catch (error) {
      this.advance(entry, "cancelFailed");
      this.deps.onCancelFailure(entry.target, error);
    }
  }

  prune(liveFlowKeys: ReadonlySet<string>): Promise<void> {
    const stopping: Array<Promise<void>> = [];
    for (const [key, entry] of this.entries) {
      if (liveFlowKeys.has(entry.target.flowKey)) continue;
      if (entry.phase === "failed" || entry.phase === "cancelling") {
        entry.detached = true;
      } else {
        this.abandon(key, entry);
        stopping.push(entry.run);
      }
    }
    return Promise.all(stopping).then(() => undefined);
  }

  private advance(entry: Entry, event: ShareImportEvent): void {
    const next = transitionShareImport(entry.phase, event);
    if (next === entry.phase) return;
    entry.phase = next;
    this.changes.notify();
  }

  private settle(key: string, entry: Entry): void {
    if (entry.detached && this.entries.get(key) === entry) this.entries.delete(key);
  }

  private abandon(key: string, entry: Entry): void {
    entry.controller.abort();
    this.entries.delete(key);
    this.changes.notify();
  }

  private begin(key: string, entry: Entry): void {
    entry.backup ??= this.deps.readDraft(entry.target.draftKey);
    this.advance(entry, "start");
    const { flowKey } = entry.target;
    this.running.set(flowKey, (this.running.get(flowKey) ?? 0) + 1);
    this.changes.notify();
    entry.run = this.runImport(key, entry).finally(() => {
      const count = (this.running.get(flowKey) ?? 1) - 1;
      if (count > 0) this.running.set(flowKey, count);
      else this.running.delete(flowKey);
      this.changes.notify();
    });
  }

  private async runImport(key: string, entry: Entry): Promise<void> {
    const { deps } = this;
    const { signal } = entry.controller;
    const { shareId, destination, draftKey } = entry.target;
    const isCurrent = () => deps.isCurrent?.(entry.target) !== false;
    try {
      if (!isCurrent()) return;
      await deps.reserve(shareId, destination);
      entry.reservedFor = destination;
      if (!isCurrent()) {
        await deps.release(shareId, destination);
        return;
      }
      if (signal.aborted) return;
      this.advance(entry, "reserved");
      const share = deps.getShare(shareId);
      if (!share) throw new Error(m(msg("The shared content is no longer in the inbox.")));
      const selected = deps.selectAttachments(share, destination.environmentId);
      if (selected.status === "pending") {
        throw new Error(m(msg("Server attachment support is still loading.")));
      }
      entry.needsRestore = true;
      let skippedAttachmentCount: number;
      try {
        ({ skippedAttachmentCount } = deps.mergeIntoDraft(draftKey, {
          text: share.text,
          attachments: selected.attachments,
          sourceShareId: shareId,
        }));
      } finally {
        entry.merged = deps.readDraft(draftKey);
      }
      if (!isCurrent() && entry.backup && entry.merged) {
        deps.undoMerge(draftKey, entry.backup, entry.merged);
        await deps.release(shareId, destination);
        return;
      }
      if (signal.aborted) return;
      this.advance(entry, "attached");
      await deps.consume(shareId);
      entry.consumed = true;
      const retainedIds = new Set(
        deps.readDraft(draftKey).attachments.map((attachment) => attachment.id),
      );
      deps.releaseUnusedAttachments(
        share.attachments.filter((attachment) => !retainedIds.has(attachment.id)),
      );
      this.advance(entry, "consumed");
      entry.backup = null;
      this.settle(key, entry);
      if (signal.aborted) return;
      const warnings = [...share.warnings, ...selected.warnings];
      if (skippedAttachmentCount > 0) {
        warnings.push(
          m(
            msg(
              "{count, plural, one {{count} shared file was skipped because this draft reached the attachment limit.} other {{count} shared files were skipped because this draft reached the attachment limit.}}",
              { count: skippedAttachmentCount },
            ),
          ),
        );
      }
      if (warnings.length > 0) deps.onWarnings(warnings);
    } catch (error) {
      if (signal.aborted || !isCurrent()) return;
      this.advance(entry, "failed");
      deps.onImportFailure(entry.target, error);
    }
  }
}
