<script lang="ts">
  import DotMatrix from "../ui/DotMatrix.svelte";
  import TaskStatusGlyph from "../session/TaskStatusGlyph.svelte";
  import { formatResetClock } from "../../lib/sessionUtils";
  import type { AgentStateMark } from "./lib/agent-link";

  interface Props {
    mark: AgentStateMark;
    label: string;
  }
  let { mark, label }: Props = $props();
  const glyphLabel = $derived(
    mark.kind === "glyph" && mark.status === "limit" && mark.limitResetsAt
      ? `${label}, resets ${formatResetClock(mark.limitResetsAt)}`
      : label,
  );
</script>

<span class="inline-flex size-4 shrink-0 items-center justify-center" title={glyphLabel}>
  {#if mark.kind === "dot"}
    <span class="flex items-center {mark.mark === 'offline' ? 'text-muted-foreground' : 'text-(--solus-status-working)'}">
      <DotMatrix mark={mark.mark} size={14} {label} />
    </span>
  {:else}
    <TaskStatusGlyph status={mark.status} label={glyphLabel} size={15} showsWord={false} />
  {/if}
</span>
