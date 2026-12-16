<script lang="ts">
  import { CircleAlert, CircleCheck, CirclePause, CircleX } from "@lucide/svelte";

  interface Props {
    name: string;
    status: { text: string; tone: "ready" | "muted" | "attention" | "error"; isIconOnly?: boolean };
  }
  let { name, status }: Props = $props();
</script>

<span class="flex min-w-0 items-center gap-2">
  <span class="truncate text-workspace-chrome leading-5 font-medium text-foreground" title={name}>{name}</span>
  <span title={status.isIconOnly ? status.text : undefined} class="flex max-w-[50%] shrink-0 items-center gap-1.5 overflow-hidden text-chrome-dense leading-5 {status.tone === 'error' ? 'text-(--solus-status-error)' : status.tone === 'attention' ? 'text-(--solus-status-permission)' : 'text-muted-foreground'}">
    {#if status.tone === "ready"}<CircleCheck size={14} class="shrink-0 text-(--solus-status-complete)" aria-hidden="true" />
    {:else if status.tone === "error"}<CircleX size={14} class="shrink-0" aria-hidden="true" />
    {:else if status.tone === "attention"}<CircleAlert size={14} class="shrink-0" aria-hidden="true" />
    {:else}<CirclePause size={14} class="shrink-0" aria-hidden="true" />{/if}
    <span class={status.isIconOnly ? "sr-only" : "truncate"}>{status.text}</span>
  </span>
</span>
