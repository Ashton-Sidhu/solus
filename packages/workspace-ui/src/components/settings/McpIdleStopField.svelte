<script lang="ts">
  /**
   * When the host stops a command that no agent uses: after a time, or never.
   * A command that never stops keeps its state (an open browser, a database
   * connection) between uses, and keeps a process on the host.
   */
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

<div class="flex min-w-0 items-center justify-between gap-3">
  <span id="idle-stop-{integration.id}" class="min-w-0 truncate text-workspace-chrome text-foreground">Stop when not used</span>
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
      class="h-8 w-32 shrink-0 rounded-lg bg-white text-xs shadow-xs/5 dark:bg-input/30 dark:hover:bg-input/30 pointer-coarse:min-h-11"
    >
      {idleStopChoiceText(idleStop)}
    </Select.Trigger>
    <Select.Content align="end" class="min-w-32">
      {#each IDLE_STOP_CHOICES as choice (choice)}
        <Select.Item value={String(choice)} label={idleStopChoiceText(choice)} />
      {/each}
    </Select.Content>
  </Select.Root>
</div>
