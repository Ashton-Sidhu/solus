<script lang="ts">
  import { initials } from "./lib/initials";

  let { name, url = "", size }: { name: string; url?: string; size: string } = $props();
</script>

{#if url}
  <img
    src={url}
    alt={name}
    class="shrink-0 rounded-full object-cover outline-1 -outline-offset-1 outline-black/5 dark:outline-white/10 {size}"
  />
{:else}
  <span
    class="grid shrink-0 place-items-center rounded-full bg-primary font-medium text-primary-foreground {size}"
  >
    {initials(name)}
  </span>
{/if}
