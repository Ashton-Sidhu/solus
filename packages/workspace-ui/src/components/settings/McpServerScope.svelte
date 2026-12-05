<script lang="ts">
  import type { Integration } from "@solus/contracts/integration-types";
  import { isOnInScope, type McpScope } from "@solus/client-core/mcp-scope";
  import { Switch } from "../ui/switch";
  import { switchInScope } from "./lib/mcp-place-actions";

  interface Props {
    serverId: string;
    integration: Integration;
    scope: McpScope;
    isReplacedHere: boolean;
    isDisabled: boolean;
  }

  let { serverId, integration, scope, isReplacedHere, isDisabled }: Props = $props();
</script>

{#if isReplacedHere}
  <span class="hidden shrink-0 text-chrome-dense text-muted-foreground @min-[30rem]/mcp:inline" title="A server of {scope.name} with the same name gives its tools here">Replaced here</span>
{/if}
<Switch
  bind:checked={() => isOnInScope(integration, scope), (isOn) => { void switchInScope(serverId, integration, scope, isOn); }}
  disabled={isDisabled}
  aria-label="Use {integration.name} in {scope.name}"
/>
