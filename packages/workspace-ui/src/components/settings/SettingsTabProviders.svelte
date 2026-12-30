<script lang="ts">
  import ProjectProviderSettings from "./ProjectProviderSettings.svelte";
  import ProviderInstancesSettings from "./ProviderInstancesSettings.svelte";
  import { untrack } from "svelte";
  import { seatsStore } from "../../contexts";
  import SeatsSettings from "../seats/SeatsSettings.svelte";
  import ProviderPanel from "../servers/ProviderPanel.svelte";
  import { hostSetupStore } from "../servers/host-setup.store.svelte";

  interface Props {
    serverId?: string;
    projectCwd?: string | null;
  }

  let { serverId, projectCwd }: Props = $props();

  const setup = $derived(serverId ? hostSetupStore.sessionFor(serverId) : null);
  const hasSeats = $derived(!!serverId && seatsStore.hasSeats.get(serverId) === true);

  $effect(() => {
    const targetServerId = serverId;
    if (!targetServerId) return;
    return untrack(() => {
      const session = hostSetupStore.sessionFor(targetServerId);
      session.retain();
      void session.refreshReadiness();
      return () => session.release();
    });
  });
</script>

{#if projectCwd && serverId}
  <ProjectProviderSettings {serverId} cwd={projectCwd} />
{:else}
  {#if serverId && setup}
    <SeatsSettings {serverId} />
    {#if !hasSeats}<ProviderPanel {setup} />{/if}
  {:else}
    <p class="text-workspace-chrome text-muted-foreground">Connect a host to manage providers, sign-in, and models.</p>
  {/if}
  {#if serverId}<ProviderInstancesSettings {serverId} />{/if}
  <p class="text-workspace-chrome text-muted-foreground">These model preferences are yours. They follow your account when settings sync is on.</p>
{/if}
