<script lang="ts">
  import ProviderMark from "../ui/ProviderMark.svelte";
  import { formatPercent } from "./lib/format";
  import { formatSpend, type ProviderSpend } from "./lib/spend";

  let { providers }: { providers: ProviderSpend[] } = $props();

  const totalUsd = $derived(providers.reduce((sum, provider) => sum + provider.costUsd, 0));
</script>

<ul class="flex flex-col gap-4.5 text-insights-table tabular-nums" aria-label="Cost by provider">
  {#each providers as provider (provider.id)}
    {@const share = provider.costUsd / totalUsd}
    <li>
      <div class="flex items-center gap-2 text-workspace-chrome">
        <span class="flex size-4.5 shrink-0 items-center justify-center">
          {#if provider.id !== "other"}<ProviderMark mark={provider.id} size={15} transparent />{/if}
        </span>
        <span class="min-w-0 flex-1 truncate">{provider.label}</span>
        <span class="font-medium">{formatSpend(provider.costUsd)}</span>
      </div>
      <div class="mt-2 h-1 overflow-hidden rounded-full bg-[var(--wash-2)]" aria-hidden="true">
        <span class="block h-full min-w-1 rounded-full" style="width:{share * 100}%;background:{provider.color}"></span>
      </div>
      <div class="flex justify-between pt-1.5 text-insights-chrome text-muted-foreground">
        <span>{provider.turns.toLocaleString()} {provider.turns === 1 ? "turn" : "turns"}</span>
        <span>{formatPercent(share)}</span>
      </div>
    </li>
  {/each}
</ul>
