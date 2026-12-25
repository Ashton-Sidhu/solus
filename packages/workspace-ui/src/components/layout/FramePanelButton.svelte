<script lang="ts">
  import { PanelLeft as SidebarSimpleIcon } from "@lucide/svelte";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import { frameChrome } from "./frame-chrome.store.svelte";
  import { comboHint } from "../../lib/keybindings/manifest";

  let {
    onDarkSky = false,
  }: {
    onDarkSky?: boolean;
  } = $props();

  const label = $derived(frameChrome.sidebarOpen ? "Collapse sidebar" : "Expand sidebar");
</script>

{#if frameChrome.toggleSidebar}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <button {...tooltipProps}
    type="button"
    class={`no-drag pointer-events-auto inline-flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent transition-[color,opacity] hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current motion-reduce:transition-none pointer-coarse:tap-area ${onDarkSky
      ? "text-white"
      : "text-(--solus-text-primary)"}`}
    onmousedown={(e) => e.stopPropagation()}
    onclick={() => frameChrome.toggleSidebar?.()}
    aria-label={label}
    aria-expanded={frameChrome.sidebarOpen}
  >
    <SidebarSimpleIcon size={15} strokeWidth={1.75} />
  </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={`${label} (${comboHint("global.toggle-sidebar")})`} />
  </TooltipUI.Root>
{/if}
