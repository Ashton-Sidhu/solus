<script lang="ts">
  import type { McpStartupIssue } from "@solus/contracts/agent-auth";
  import { startupServers } from "../../contexts/mcp/startup.svelte";
  import { agentAuthStore } from "../../contexts/seats/agent-auth.store.svelte";
  import { toasts } from "../../lib/toasts";
  import AgentAuthCard from "../seats/AgentAuthCard.svelte";
  import { Button } from "../ui/button";
  import McpBulkList from "./McpBulkList.svelte";
  import { startupRows } from "./lib/mcp-bulk";
  import McpServerIcon from "./McpServerIcon.svelte";
  import McpServerLabel from "./McpServerLabel.svelte";

  interface Props {
    serverId: string;
    hostLabel: string;
  }
  let { serverId, hostLabel }: Props = $props();

  const statuses = {
    disabled: { text: "Disabled", tone: "muted", isIconOnly: true },
    "needs-auth": { text: "Sign in required", tone: "attention" },
    failed: { text: "Failed to start", tone: "error" },
  } as const;

  const issues = $derived(startupServers.issues(serverId));
  const disabled = $derived(startupServers.disabled(serverId));
  const showsProvider = $derived(new Set([...issues, ...disabled].map((issue) => issue.target.provider)).size > 1);

  async function toggle(issue: McpStartupIssue) {
    try {
      await startupServers.toggle(serverId, issue);
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : "Could not change the server.");
    }
  }
</script>

<div class="flex min-w-0 flex-col gap-8">
  {#if issues.length}
    {@render list("Needs attention", issues)}
  {/if}
  {#if disabled.length}
    {@render list("Disabled", disabled)}
  {/if}
  {#if !issues.length && !disabled.length}
    <p class="text-workspace-chrome text-muted-foreground">Every MCP server in your agents’ configuration on {hostLabel} started.</p>
  {/if}
  {#if agentAuthStore.flow?.sessionId === "settings-mcp"}
    <AgentAuthCard />
  {/if}
  <p class="text-chrome-dense text-muted-foreground">
    These servers come from your agents’ own configuration on {hostLabel}, not from Solus. Disabling one skips it when Solus starts the agent; the configuration file stays unchanged.
  </p>
</div>

{#snippet list(title: string, entries: McpStartupIssue[])}
  <section class="flex min-w-0 flex-col gap-1" aria-label={title}>
    <h2 class="flex min-h-7 items-center gap-2 text-chrome-dense font-medium text-muted-foreground">
      {title}<span class="font-normal tabular-nums">{entries.length}</span>
    </h2>
    <McpBulkList rows={startupRows(serverId, entries)} {hostLabel} label={title} startup>
      {#snippet children(pick)}
        <ul>
          {#each entries as issue (issue.target.provider + issue.target.server)}
            {@const target = issue.target}
            {@const provider = target.provider === "codex" ? "Codex" : "Claude"}
            {@const action = issue.status === "disabled" ? "Enable" : "Disable"}
            <li class="-mx-2 flex min-h-11 min-w-0 items-center gap-3.5 rounded-md px-2 py-1 transition-colors duration-100 hover:bg-muted/50">
              {@render pick(JSON.stringify(target))}
              <McpServerIcon name={target.server} url="" />
              <div class="flex min-w-0 flex-1 items-center gap-3">
                <McpServerLabel name={target.server} status={statuses[issue.status]} />
                {#if showsProvider}<span class="shrink-0 text-chrome-dense text-muted-foreground">{provider}</span>{/if}
              </div>
              <div class="flex shrink-0 items-center justify-end gap-1">
                {#if issue.status === "needs-auth"}
                  <Button size="sm" class="text-workspace-chrome pointer-coarse:min-h-11"
                    aria-label="Sign in to {target.server} for {provider}"
                    onclick={() => agentAuthStore.start(serverId, "settings-mcp", target, target.server)}>Sign in</Button>
                {/if}
                <Button variant={issue.status === "disabled" ? "outline" : "ghost"} size="sm"
                  class="w-18 text-workspace-chrome pointer-coarse:min-h-11 {issue.status === 'disabled' ? '' : 'text-muted-foreground'}"
                  aria-label="{action} {target.server} for {provider}"
                  onclick={() => toggle(issue)}>{action}</Button>
              </div>
            </li>
          {/each}
        </ul>
      {/snippet}
    </McpBulkList>
  </section>
{/snippet}
