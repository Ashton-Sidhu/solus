<script lang="ts">
  import type { IntegrationIcon } from "@solus/contracts/integration-types";
  import { cn } from "../../lib/tw";
  import { monogramHue, serverIconUrl } from "./lib/integration-labels";

  interface Props { name: string; url: string; icon?: string; serverIcon?: IntegrationIcon; class?: string }
  let { name, url, icon, serverIcon, class: className }: Props = $props();

  let hasFailed = $state(false);
  const src = $derived(icon ?? serverIconUrl(url));
  const isCommand = $derived(!icon && (url === "" || url.startsWith("stdio:")));
</script>

{#if serverIcon}
  <img src={serverIcon.light} alt="" class={cn("size-8 shrink-0 rounded-lg border border-border/50 bg-white object-contain p-1.5 shadow-xs", serverIcon.dark && "dark:hidden", className)} />
  {#if serverIcon.dark}
    <img src={serverIcon.dark} alt="" class={cn("hidden size-8 shrink-0 rounded-lg border border-border/50 bg-card object-contain p-1.5 dark:block", className)} />
  {/if}
{:else if isCommand || hasFailed}
  <span style="--tile-hue: {monogramHue(name)}"
    class={cn("grid size-8 shrink-0 place-items-center rounded-lg border border-[oklch(0.88_0.05_var(--tile-hue))] bg-[oklch(0.96_0.035_var(--tile-hue))] text-[15px] font-semibold text-[oklch(0.48_0.11_var(--tile-hue))] dark:border-[oklch(0.4_0.05_var(--tile-hue))] dark:bg-[oklch(0.3_0.045_var(--tile-hue))] dark:text-[oklch(0.85_0.09_var(--tile-hue))]", className)}
    aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
{:else}
  <img {src} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => (hasFailed = true)}
    class={cn("size-8 shrink-0 rounded-lg border border-border/50 bg-white object-contain p-1.5 shadow-xs", className)} />
{/if}
