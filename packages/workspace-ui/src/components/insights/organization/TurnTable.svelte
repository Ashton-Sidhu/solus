<script lang="ts">
  import type { OrganizationInsightsTurn } from "@solus/contracts/organization-insights";
  import { formatCost, formatDuration } from "../lib/format";
  import { hostLabel, isFailedStatus, memberLabel, modelLabel, startedLabel, statusWord } from "../lib/organization-insights";
  import MemberAvatar from "./MemberAvatar.svelte";

  /**
   * The organization's turns, newest first. Every lane has a fixed width, so the
   * columns line up across rows whatever a row holds. A narrow pane drops the
   * model, then the host; the prompt always keeps the room left.
   */
  interface Props {
    rows: OrganizationInsightsTurn[];
    /** The turn open in the sheet. */
    openTraceId: string | null;
    now: number;
    onOpen: (row: OrganizationInsightsTurn) => void;
  }

  let { rows, openTraceId, now, onOpen }: Props = $props();
</script>

<div class="flex flex-col" role="table" aria-label="Turns">
  <div class="flex h-8 shrink-0 items-center gap-3 border-b border-(--hairline-strong) px-2 text-[12px] leading-4 text-muted-foreground" role="row">
    <span class="w-3 shrink-0" role="columnheader" aria-label="Status"></span>
    <span class="w-24 shrink-0" role="columnheader">Started</span>
    <span class="min-w-0 flex-1" role="columnheader">Prompt</span>
    <span class="w-33 shrink-0 @max-[40rem]:hidden" role="columnheader">Member</span>
    <span class="w-28 shrink-0 @max-[56rem]:hidden" role="columnheader">Host</span>
    <span class="w-32 shrink-0 @max-[64rem]:hidden" role="columnheader">Model</span>
    <span class="w-16 shrink-0 text-right" role="columnheader">Duration</span>
    <span class="w-14 shrink-0 text-right @max-[32rem]:hidden" role="columnheader">Cost</span>
  </div>
  {#each rows as row (`${row.hostId}/${row.traceId}`)}
    {@const member = memberLabel(row)}
    <button
      type="button"
      class={[
        "flex h-10 w-full shrink-0 cursor-pointer items-center gap-3 border-b border-(--hairline) px-2 text-left outline-none transition-colors hover:bg-(--wash-1) focus-visible:bg-(--wash-2) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:h-12",
        openTraceId === row.traceId && "bg-(--wash-3) hover:bg-(--wash-3)",
      ]}
      role="row"
      aria-label="{statusWord(row.status)} turn: {row.prompt || 'No prompt'}"
      onclick={() => onOpen(row)}
    >
      <span class="flex w-3 shrink-0 justify-center" role="cell">
        <span
          class={["size-1.5 shrink-0 rounded-full", isFailedStatus(row.status) ? "bg-(--failure)" : "bg-(--solus-status-live)"]}
          title={statusWord(row.status)}
        ></span>
      </span>
      <span class="w-24 shrink-0 truncate font-mono text-[12px] leading-4 text-muted-foreground" role="cell">{startedLabel(row.startedAt, now)}</span>
      <span class="min-w-0 flex-1 truncate text-[13px] leading-4 text-foreground" role="cell">{row.prompt || "—"}</span>
      <span class="flex w-33 min-w-0 shrink-0 items-center gap-2 overflow-hidden @max-[40rem]:hidden" role="cell">
        <MemberAvatar userId={row.userId} label={member} />
        <span class="truncate text-[13px] leading-4 text-foreground" title={row.userEmail ?? undefined}>{member}</span>
      </span>
      <span class="w-28 shrink-0 truncate text-[13px] leading-4 text-(--solus-text-secondary) @max-[56rem]:hidden" role="cell">{hostLabel(row)}</span>
      <span class="w-32 shrink-0 truncate text-[13px] leading-4 text-(--solus-text-secondary) @max-[64rem]:hidden" role="cell">{modelLabel(row)}</span>
      <span class="w-16 shrink-0 text-right font-mono text-[12px] leading-4 text-foreground" role="cell">{formatDuration(row.durationMs)}</span>
      <span class="w-14 shrink-0 text-right font-mono text-[12px] leading-4 text-foreground @max-[32rem]:hidden" role="cell">{formatCost(row.costUsd)}</span>
    </button>
  {/each}
</div>
