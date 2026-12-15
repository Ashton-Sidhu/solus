<script lang="ts">
  import RouteLoadError from "../ui/RouteLoadError.svelte";
  import { getWorkspaceContext } from "../../contexts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import AutomationLaunchpad from "./AutomationLaunchpad.svelte";
  import AutomationBuilderSkeleton from "./AutomationBuilderSkeleton.svelte";

  let { params, paneId }: RouteSurfaceProps<"automation"> = $props();

  let loadAttempt = $state(0);
  const session = getWorkspaceContext();
  const pane = paneActions(() => paneId);

  const automation = $derived(
    params.automationId === null ? null : (session.automationsStore.get(params.automationId) ?? null),
  );
</script>

{#if params.automationId === null}
  {#key params.serverId}
    <AutomationLaunchpad
      inline
      originServerId={params.serverId}
      onOpen={(created) => {
        const current = session.router.params("automation");
        if (current?.automationId === null && current.serverId === params.serverId) {
          session.router.navigate({ name: "automation", params: { automationId: created.id } }, { inPlace: true });
        }
      }}
      onClose={pane.close}
    />
  {/key}
{:else if !automation}
  <AutomationBuilderSkeleton />
{:else}
  {#key automation.id}
    {#key loadAttempt}
    {#await import("./AutomationBuilder.svelte")}
      <AutomationBuilderSkeleton />
    {:then automationModule}
      {@const AutomationBuilder = automationModule.default}
      <AutomationBuilder
        {automation}
        originServerId={params.serverId}
        inline
        onClose={pane.close}
        onDone={pane.close}
      />
    {:catch error}
      <RouteLoadError {error} compact onRetry={() => (loadAttempt += 1)} />
    {/await}
    {/key}
  {/key}
{/if}
<PaneChrome
  onClose={pane.close}
  onToggleMaximize={pane.toggleMaximize}
  maximized={pane.maximized}
  closeLabel="Close automation"
/>
