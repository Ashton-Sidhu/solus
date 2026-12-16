<script lang="ts">
  import { DEFAULT_IDLE_STOP_MINUTES, type Integration } from "@solus/contracts/integration-types";
  import { IDLE_STOP_CHOICES, idleStopChoiceText } from "@solus/contracts/integrations/command-server";
  import { mcpStore } from "../../contexts/mcp";
  import * as Select from "../ui/select";

  interface Props {
    serverId: string;
    integration: Integration;
    isDisabled: boolean;
  }

  let { serverId, integration, isDisabled }: Props = $props();

  const idleStop = $derived(integration.idleStop ?? DEFAULT_IDLE_STOP_MINUTES);
</script>

<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @min-[31rem]:ml-auto">
  <span id="idle-stop-{integration.id}" class="text-workspace-chrome text-(--solus-text-secondary)">Stop when idle</span>
  <Select.Root
    type="single"
    value={String(idleStop)}
    disabled={isDisabled}
    onValueChange={(next) => {
      const choice = IDLE_STOP_CHOICES.find((candidate) => String(candidate) === next);
      if (choice !== undefined && choice !== idleStop) void mcpStore.integrations.update(serverId, { id: integration.id, idleStop: choice });
    }}
  >
    <Select.Trigger
      size="sm"
      aria-labelledby="idle-stop-{integration.id}"
      class="shrink-0 text-workspace-chrome hover:bg-muted pointer-coarse:min-h-11"
    >
      {idleStopChoiceText(idleStop)}
    </Select.Trigger>
    <Select.Content align="end">
      {#each IDLE_STOP_CHOICES as choice (choice)}
        <Select.Item value={String(choice)} label={idleStopChoiceText(choice)} />
      {/each}
    </Select.Content>
  </Select.Root>
</div>
