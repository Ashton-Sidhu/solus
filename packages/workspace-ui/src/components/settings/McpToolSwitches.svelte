<script lang="ts">
  import { toolAccess, type IntegrationToolSummary } from "@solus/contracts/integration-types";
  import { Switch } from "../ui/switch";
  import { firstLine } from "./lib/integration-labels";
  import { cn } from "../../lib/tw";

  interface Props {
    integrationName: string;
    tools: IntegrationToolSummary[];
    disabledTools: ReadonlySet<string>;
    isDisabled?: boolean;
    onToggle: (toolName: string, isOn: boolean) => void;
    class?: string;
    isQuiet?: boolean;
  }

  let { integrationName, tools, disabledTools, isDisabled = false, onToggle, class: className, isQuiet = false }: Props = $props();

  const showsAccess = $derived(!isQuiet || new Set(tools.map(toolAccess)).size > 1);
</script>

<div class={cn("@container/tools max-h-80 overflow-x-hidden overflow-y-auto", className)}>
  <ul class="grid grid-cols-1 gap-x-10 @min-[40rem]/tools:grid-cols-2" aria-label="Tools of {integrationName}">
    {#each tools as tool (tool.name)}
      {@const access = toolAccess(tool)}
      {@const label = tool.title || tool.name}
      <li class="flex min-w-0 items-center gap-3 pointer-coarse:min-h-11 {isQuiet ? 'py-1.5' : 'py-2'}">
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 items-center gap-1.5">
            <span class="truncate text-workspace-chrome leading-5 text-foreground" title={isQuiet && tool.description ? `${tool.name}: ${firstLine(tool.description)}` : tool.name}>{label}</span>
            {#if showsAccess}
            <span class="shrink-0 rounded-md px-1.5 text-chrome-dense leading-5 {access === 'Read'
              ? 'bg-muted text-(--solus-text-secondary)'
              : access === 'Write'
                ? 'bg-(--solus-accent-soft) text-(--solus-accent)'
                : 'bg-(--solus-status-error-bg) text-(--solus-status-error)'}">{access}</span>
            {/if}
          </div>
          {#if !isQuiet && firstLine(tool.description)}
            <span class="block truncate text-chrome-dense leading-5 text-muted-foreground" title={tool.description}>{firstLine(tool.description)}</span>
          {/if}
        </div>
        <Switch
          bind:checked={() => !disabledTools.has(tool.name), (isOn) => onToggle(tool.name, isOn)}
          disabled={isDisabled}
          aria-label="Let agents use {label}"
        />
      </li>
    {/each}
  </ul>
</div>
