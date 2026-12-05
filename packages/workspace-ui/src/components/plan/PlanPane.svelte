<script lang="ts">
  import RouteLoadError from "../ui/RouteLoadError.svelte";
  import { getWorkspaceContext, getPlanStore } from "../../contexts";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import { paneActions } from "../ui/lib/pane-actions.svelte";
  import PaneChrome from "../ui/PaneChrome.svelte";
  import PlanModalSkeleton from "./PlanModalSkeleton.svelte";

  let { params, paneId }: RouteSurfaceProps<"plan"> = $props();

  let loadAttempt = $state(0);
  const session = getWorkspaceContext();
  const planStore = getPlanStore();
  const pane = paneActions(() => paneId);

  const activePlan = $derived.by(() => {
    const plan = params.planId ? planStore.get(params.planId) : planStore.previewPlan;
    if (!plan?.content.trim()) return null;
    return plan;
  });

  function close() {
    if (planStore.previewDescriptor) {
      if (pane.isLeading) {
        session.closePlanPreview();
        return;
      }
      planStore.dismissPreview();
    }
    pane.close();
  }
</script>

{#if activePlan}
  {#key loadAttempt}
    {#await import("./PlanModal.svelte")}
    <PlanModalSkeleton />
  {:then planModule}
    {@const PlanModal = planModule.default}
    <PlanModal plan={activePlan} minimizeOutline={!pane.isLeading} onClose={close} />
  {:catch error}
      <RouteLoadError {error} compact onRetry={() => (loadAttempt += 1)} />
    {/await}
    {/key}
{:else}
  <PlanModalSkeleton />
{/if}
<PaneChrome
  onClose={close}
  onToggleMaximize={pane.toggleMaximize}
  maximized={pane.maximized}
  closeLabel="Close plan"
  closeTestId="plan-modal-close"
  raised="pill"
/>
