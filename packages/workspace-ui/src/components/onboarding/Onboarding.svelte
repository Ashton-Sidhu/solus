<script lang="ts">
  import LoadingCover from "./LoadingCover.svelte";

  let { setup }: { setup: boolean } = $props();
</script>

{#if setup}
  {#await import("./OnboardingSurface.svelte")}
    <LoadingCover />
  {:then { default: OnboardingSurface }}
    <OnboardingSurface />
  {/await}
{/if}
