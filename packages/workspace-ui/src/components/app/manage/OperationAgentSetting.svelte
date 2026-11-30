<script lang="ts">
  import { appOperationAgentDefault, appOperationAgentSetting, appOperationAgentSettingSchema, type AppOperation, type AppOperationAgentSetting, type AppOperationAgentSettings } from "@solus/contracts/apps";
  import { OPERATION_AGENT_SETTINGS, operationAgentSettingLabel } from "@solus/client-core/app-operations";
  import { appsStore } from "../../../contexts/apps/apps.store.svelte";
  import { toasts } from "../../../lib/toasts";
  import { Button } from "../../ui/button";
  import * as Select from "../../ui/select";

  /**
   * What agents may do with one operation (plans/035-external-mcp-server.md §7.3): ask
   * first, run, or off. The app's `requiresApproval` gives the default; the
   * person's choice replaces it until they go back to the default. The picker
   * shows what the host holds, so a change the host refused does not stay.
   */
  interface Props {
    serverId: string;
    appId: string;
    operation: AppOperation;
    chosen: AppOperationAgentSettings;
    /** The switch of the whole app: with it off, no operation is a tool. */
    agentAccess: boolean;
  }
  let { serverId, appId, operation, chosen, agentAccess }: Props = $props();

  const setting = $derived(appOperationAgentSetting(operation, chosen));
  const appDefault = $derived(appOperationAgentDefault(operation));
  const hasChoice = $derived(chosen[operation.name] !== undefined);
  let isBusy = $state(false);

  async function save(next: AppOperationAgentSetting | null) {
    if (isBusy) return;
    isBusy = true;
    try {
      await appsStore.setOperationAgentSetting(serverId, appId, operation.name, next);
    } catch (cause) {
      toasts.error(`${operation.name} was not changed for agents`, { description: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      isBusy = false;
    }
  }

  function choose(value: string) {
    const next = appOperationAgentSettingSchema.safeParse(value);
    if (next.success && next.data !== setting) void save(next.data);
  }
</script>

<div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-(--solus-text-tertiary)" data-testid="app-operation-agent-setting">
  <span>Agents</span>
  <Select.Root type="single" value={setting} onValueChange={choose} disabled={isBusy || !agentAccess}>
    <Select.Trigger size="sm" class="text-[13px] text-foreground" aria-label="What agents may do with {operation.name}" title={agentAccess ? undefined : "Agent access is off for this app."} data-testid="app-operation-agent-setting-trigger">
      {operationAgentSettingLabel(setting)}
    </Select.Trigger>
    <Select.Content align="start" class="w-72">
      {#each OPERATION_AGENT_SETTINGS as option (option.setting)}
        <Select.Item value={option.setting} label={option.label} class="items-start py-1.5 whitespace-normal">
          <span class="flex min-w-0 flex-col gap-0.5 whitespace-normal">
            <span class="text-[13px] text-foreground">{option.label}{#if option.setting === appDefault}<span class="text-(--solus-text-tertiary)"> · app default</span>{/if}</span>
            <span class="text-xs text-pretty text-(--solus-text-tertiary)">{option.detail}</span>
          </span>
        </Select.Item>
      {/each}
    </Select.Content>
  </Select.Root>
  {#if !agentAccess}
    <span>Agent access is off for this app.</span>
  {:else if hasChoice}
    <Button size="xs" variant="ghost" class="-ml-1 text-xs font-normal text-(--solus-text-secondary)" disabled={isBusy} onclick={() => void save(null)} data-testid="app-operation-agent-default">
      Use the app's default ({operationAgentSettingLabel(appDefault)})
    </Button>
  {:else}
    <span>The app's default</span>
  {/if}
</div>
