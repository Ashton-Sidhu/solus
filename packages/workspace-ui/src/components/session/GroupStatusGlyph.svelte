<script lang="ts">
  import { AlarmClock } from "@lucide/svelte";
  import type { SessionGroupStatus } from "@solus/client-core/session-groups";
  import DotMatrix from "../ui/DotMatrix.svelte";
  import TaskStatusGlyph from "./TaskStatusGlyph.svelte";
  import { GROUP_STATUS_LABEL } from "./lib/session-tree";

  let { status }: { status: SessionGroupStatus } = $props();
  const label = $derived(GROUP_STATUS_LABEL[status]);
</script>

<span class="flex shrink-0 items-center" title={label}>
  {#if status === "woke"}
    <AlarmClock size={16} class="text-(--solus-status-unread)" role="img" aria-label={label} />
  {:else if status === "running" || status === "starting" || status === "background"}
    <span class="flex size-4 items-center justify-center text-(--solus-status-working)">
      <DotMatrix mark={status === "running" ? "working" : status} {label} />
    </span>
  {:else}
    <TaskStatusGlyph {status} {label} showsWord={false} />
  {/if}
</span>
