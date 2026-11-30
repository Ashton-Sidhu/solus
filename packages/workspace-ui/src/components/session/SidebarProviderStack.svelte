<script lang="ts">
  import type { AgentId } from "@solus/contracts/types";
  import { providerMark } from "../insights/lib/provider";
  import { sidebarProviderLabel } from "./lib/sidebar-provider";
  import ProviderMark from "../ui/ProviderMark.svelte";

  let { provider, earlierProviders = [] }: {
    provider?: AgentId | null;
    earlierProviders?: readonly AgentId[];
  } = $props();

  const activeMark = $derived(providerMark(provider));
  const earlierMarks = $derived(earlierProviders
    .flatMap((earlier) => {
      const mark = providerMark(earlier);
      return mark && mark !== activeMark ? [mark] : [];
    })
    .slice(-2));
  const label = $derived(sidebarProviderLabel(provider, earlierProviders));
</script>

{#if activeMark}
  <span class="flex shrink-0 items-center" role="img" aria-label={label} title={label}>
    <span class="flex items-center" aria-hidden="true">
      {#each earlierMarks as mark (mark)}
        <!-- Cut out the next logo's box so the overlap works on any row background. -->
        <span class="z-0 -mr-[6px] flex w-3 shrink-0 justify-center opacity-40 [mask-image:radial-gradient(circle_at_12px_50%,transparent_8.5px,black_9px)]">
          <ProviderMark {mark} size={12} transparent />
        </span>
      {/each}
      <span class="relative flex w-3 shrink-0 justify-center">
        <ProviderMark mark={activeMark} size={12} transparent />
      </span>
    </span>
  </span>
{/if}
