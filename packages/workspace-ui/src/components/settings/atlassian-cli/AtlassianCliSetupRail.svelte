<script lang="ts">
  /**
   * The setup of the Atlassian CLI server as a timeline, outside the connect
   * dialog (docs/plans/atlassian-cli-server.md §13): in the server's row
   * while it is not connected, and in a conversation's connect card. The
   * steps are Install, Sign in, and Choose site; the row adds its server
   * before them and its tools after them.
   */
  import { untrack } from "svelte";
  import StepRail from "../../steps/StepRail.svelte";
  import type { StepRailState } from "../../steps/lib/step-rail";
  import { mcpStore } from "../../../contexts/mcp";
  import AtlassianCliStep from "./AtlassianCliStep.svelte";
  import { cliSetupSteps, cliSetupViewKey, isCliSetupStepKey, qualifiedCliSetup } from "./lib/cli-setup-steps";
  import { keepFocusIn } from "./lib/keep-focus.svelte";

  interface RailStep {
    key: string;
    title: string;
    hint: string;
    state: StepRailState;
  }

  interface Props {
    serverId: string;
    integrationId: string;
    hostLabel?: string;
    /** The steps of the surface before and after the setup's own. */
    before?: RailStep[];
    after?: RailStep[];
    /** The connect card's buttons. */
    compact?: boolean;
    /**
     * The surface drives the setup: the sign-in starts by itself when the
     * install is done. The connect card does; the server's row waits for the person.
     */
    drives?: boolean;
    isOffline?: boolean;
  }

  let { serverId, integrationId, hostLabel, before = [], after = [], compact = false, drives = false, isOffline = false }: Props = $props();

  let usesApiToken = $state(false);
  let rootEl = $state<HTMLDivElement | null>(null);

  const hostSetup = $derived(mcpStore.cliSetups.states.get(serverId));
  const setup = $derived(hostSetup?.setup ? qualifiedCliSetup(hostSetup.setup, mcpStore.integrations.connection(serverId, integrationId)) : null);
  const steps = $derived<RailStep[]>([...before, ...cliSetupSteps(setup, { hostLabel, usesApiToken }), ...after]);

  $effect(() => {
    const hostId = serverId;
    const id = integrationId;
    const isDriver = drives;
    return untrack(() => isDriver ? mcpStore.cliSetups.drive(hostId, id) : mcpStore.cliSetups.watch(hostId, id));
  });

  keepFocusIn(() => rootEl, () => cliSetupViewKey(setup, usesApiToken));
</script>

<div bind:this={rootEl} class="min-w-0" data-testid="atlassian-cli-setup">
  <StepRail {steps}>
    {#snippet detail(step)}
      {#if isCliSetupStepKey(step.key) && step.state !== "done" && step.state !== "next"}
        <div class="mt-3 flex min-w-0 flex-col gap-3" data-step-controls>
          <AtlassianCliStep {serverId} {integrationId} step={step.key} bind:usesApiToken {compact} {isOffline} />
        </div>
      {/if}
    {/snippet}
  </StepRail>
</div>
