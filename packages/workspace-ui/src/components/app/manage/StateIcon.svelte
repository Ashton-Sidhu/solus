<script lang="ts">
  import { CircleCheck as OkIcon, CircleDashed as IdleIcon, CircleX as FailedIcon, Clock as WarningIcon } from "@lucide/svelte";
  import DotMatrix from "../../ui/DotMatrix.svelte";
  import { DOT_MATRIX_BOX_PX } from "../../ui/lib/dot-matrix";
  import type { ManageState } from "./lib/states";

  interface Props {
    state: ManageState;
    label?: string;
    size?: number;
    class?: string;
  }
  let { state, label, size = 16, class: className = "" }: Props = $props();

  const dotBox = $derived((size * DOT_MATRIX_BOX_PX) / 16);
</script>

<span
  class="inline-flex shrink-0 items-center justify-center {state === 'running' || state === 'starting'
    ? 'text-(--solus-status-working)'
    : state === 'offline'
      ? 'text-muted-foreground'
      : state === 'ok'
        ? 'text-(--solus-status-complete)'
        : state === 'failed'
          ? 'text-(--destructive)'
          : state === 'warning'
            ? 'text-(--warning)'
            : 'text-(--solus-text-tertiary)'} {className}"
  style:width="{size}px"
  style:height="{size}px"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
  title={label}
  data-state={state}
>
  {#if state === "running"}
    <DotMatrix mark="working" size={dotBox} />
  {:else if state === "starting"}
    <DotMatrix mark="starting" size={dotBox} />
  {:else if state === "offline"}
    <DotMatrix mark="offline" size={dotBox} />
  {:else if state === "ok"}
    <OkIcon {size} strokeWidth={2.25} />
  {:else if state === "failed"}
    <FailedIcon {size} strokeWidth={2.25} />
  {:else if state === "warning"}
    <WarningIcon {size} strokeWidth={2.25} />
  {:else}
    <IdleIcon {size} strokeWidth={2.25} />
  {/if}
</span>
