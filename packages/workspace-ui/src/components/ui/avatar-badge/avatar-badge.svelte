<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    children,
    badge,
    surface = "bg-background",
    class: className = "",
  }: {
    children: Snippet;
    badge?: Snippet;
    surface?: string;
    class?: string;
  } = $props();
</script>

<span class="relative inline-grid shrink-0 place-items-center {className}">
  {@render children()}
  {#if badge}
    <span class="absolute -right-1 -bottom-1 grid place-items-center rounded-full p-px {surface}" aria-hidden="true">
      {@render badge()}
    </span>
  {/if}
</span>
