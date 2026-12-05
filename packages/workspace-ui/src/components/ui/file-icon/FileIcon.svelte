<script module lang="ts">
  import type { resolveFileIcon as ResolveFileIcon } from "@solus/client-core/file-icons";

  let resolveIcon = $state<typeof ResolveFileIcon | null>(null);
  void import("@solus/client-core/file-icons").then((module) => (resolveIcon = module.resolveFileIcon));
</script>

<script lang="ts">
  let { path, size = 14, class: className = "", specificOnly = false }: {
    path: string;
    size?: number;
    class?: string;
    specificOnly?: boolean;
  } = $props();

  const icon = $derived(resolveIcon?.(path));
</script>

{#if !(specificOnly && icon?.token === "default")}
<span class="inline-flex shrink-0 items-center justify-center [&>svg]:size-full {className}" style:width="{size}px" style:height="{size}px" aria-hidden="true">
  {#if icon}
    {@html icon.svg}
  {/if}
</span>
{/if}
