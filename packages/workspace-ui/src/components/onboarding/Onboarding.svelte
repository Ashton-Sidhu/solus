<script lang="ts">
  import LoadingCover from "./LoadingCover.svelte";

  let { setup }: { setup: boolean } = $props();
  let touring = $state(false);
</script>

{#if setup}
  {#await import("./OnboardingSurface.svelte")}
    <LoadingCover />
  {:then { default: OnboardingSurface }}
    <OnboardingSurface onstarttour={() => touring = true} />
  {/await}
{:else if touring}
  {#await import("./WorkspaceTour.svelte") then { default: WorkspaceTour }}
    <WorkspaceTour onfinish={() => touring = false} />
  {/await}
{/if}
