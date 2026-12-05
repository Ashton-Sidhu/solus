<script lang="ts">
  import { CircleCheck as CircleCheckIcon } from "@lucide/svelte";

  interface Props {
    connected: boolean;
    provider: string;
  }

  let { connected, provider }: Props = $props();
</script>

{#if connected}
  <CircleCheckIcon
    size={13}
    role="img"
    aria-label="{provider} is connected"
    class="ml-1.5 inline-block shrink-0 align-[-0.15em] text-(--solus-status-complete)"
  />
{/if}
