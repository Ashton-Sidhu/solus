<script lang="ts">
  import { CloudOff as CloudOffIcon } from "@lucide/svelte";
  import type { OutboxOp } from "@solus/contracts/outbox-types";
  import { failedWriteText } from "../../../contexts/outbox/issue-writes";
  import { Button } from "../../ui/button";

  interface Props {
    fromCache: boolean;
    refreshing: boolean;
    onRefresh: () => void;
    undeliveredWrites: OutboxOp[];
    onDismissFailed: () => void;
  }

  let { fromCache, refreshing, onRefresh, undeliveredWrites, onDismissFailed }: Props = $props();

  const failedWrites = $derived(undeliveredWrites.filter((write) => write.state === "failed"));
  const pendingCount = $derived(undeliveredWrites.length - failedWrites.length);
</script>

{#if fromCache || undeliveredWrites.length}
  <div class="mx-auto flex w-full max-w-[1420px] flex-col gap-2 px-[52px] pt-4 @max-[60rem]:px-6 @max-[42rem]:px-4">
    {#if fromCache}
      <div
        class="flex flex-wrap items-center gap-2 rounded-md border-[.5px] border-[var(--hairline)] bg-[var(--wash-1)] px-3 py-2 text-xs text-muted-foreground"
        role="status"
      >
        <CloudOffIcon size={13} class="shrink-0" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          The provider did not answer. This is the last copy on this host.
        </span>
        <Button variant="outline" size="xs" disabled={refreshing} onclick={onRefresh}>
          {refreshing ? "Reading…" : "Try again"}
        </Button>
      </div>
    {/if}
    {#if undeliveredWrites.length}
      <div
        class="flex items-start gap-2 rounded-md border-[.5px] border-[var(--hairline)] bg-[var(--wash-1)] px-3 py-2 text-xs text-muted-foreground"
        role="status"
      >
        <span
          class="mt-[5px] size-1.5 shrink-0 rounded-full {failedWrites.length ? 'bg-(--failure)' : 'bg-(--warning)'}"
          aria-hidden="true"
        ></span>
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          {#if pendingCount}
            <span>
              {pendingCount} update{pendingCount === 1 ? "" : "s"} from your session{pendingCount === 1 ? "" : "s"}
              waiting to sync
            </span>
          {/if}
          {#each failedWrites as write (write.id)}
            <span class="break-words">{failedWriteText(write)}</span>
          {/each}
        </div>
        {#if failedWrites.length}
          <Button variant="outline" size="xs" onclick={onDismissFailed}>Dismiss</Button>
        {/if}
      </div>
    {/if}
  </div>
{/if}
