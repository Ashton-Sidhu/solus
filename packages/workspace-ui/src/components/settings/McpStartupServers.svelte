<script lang="ts">
  import type { McpStartupIssue } from "@solus/contracts/agent-auth";
  import { hosts } from "../../contexts";
  import { startupServers } from "../../contexts/mcp/startup.svelte";
  import { agentAuthStore } from "../../contexts/seats/agent-auth.store.svelte";
  import { abbreviateHome } from "../../lib/paths";
  import { toasts } from "../../lib/toasts";
  import AgentAuthCard from "../seats/AgentAuthCard.svelte";
  import { Button } from "../ui/button";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import McpBulkList from "./McpBulkList.svelte";
  import { startupRows } from "./lib/mcp-bulk";
  import McpServerIcon from "./McpServerIcon.svelte";
  import McpServerLabel from "./McpServerLabel.svelte";

  interface Props {
    kind: "issues" | "disabled";
  }
  let { kind }: Props = $props();

  const statuses = {
    disabled: { text: "Disabled", tone: "muted", isIconOnly: true },
    "needs-auth": { text: "Sign in required", tone: "attention" },
    failed: { text: "Failed to start", tone: "error" },
  } as const;

  const groups = $derived(startupServers.groups(kind));

  async function toggle(serverId: string, issue: McpStartupIssue) {
    try {
      await startupServers.toggle(serverId, issue);
    } catch (error) {
      toasts.error(error instanceof Error ? error.message : "Could not change the server.");
    }
  }
</script>

{#each groups as [serverId, issues] (serverId)}
  <section class="@container/startup flex min-w-0 flex-col gap-1" aria-labelledby="mcp-{kind}-{serverId}">
    <h2 id="mcp-{kind}-{serverId}" class="flex min-h-7 items-center gap-2 text-chrome-dense font-medium text-muted-foreground">
      {kind === "disabled" ? "Disabled" : "Startup issues"}
      <span class="font-normal tabular-nums">{issues.length}</span>
      {#if groups.length > 1}<span class="ml-auto truncate font-normal">{hosts.get(serverId).name ?? serverId}</span>{/if}
    </h2>
    <McpBulkList rows={startupRows(serverId, issues)} hostLabel={hosts.get(serverId).name ?? serverId} label={kind} startup>
      {#snippet children(pick)}
        <ul>
          {#each issues as issue (JSON.stringify(issue.target))}
            {@const target = issue.target}
            {@const provider = target.provider === "codex" ? "Codex" : "Claude"}
            {@const action = issue.status === "disabled" ? "Enable" : "Disable"}
            <li class="-mx-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 transition-colors duration-100 hover:bg-muted/50">
              {@render pick(JSON.stringify(target))}
              <div class="flex min-w-0 flex-1 basis-64 items-center gap-3.5">
                <McpServerIcon name={target.server} url="" />
                <div class="flex min-w-0 flex-1 flex-col @min-[44rem]/startup:grid @min-[44rem]/startup:grid-cols-2 @min-[44rem]/startup:items-center @min-[44rem]/startup:gap-4">
                  <McpServerLabel name={target.server} status={statuses[issue.status]} />
                  <div class="flex min-w-0 items-center gap-1.5 text-chrome-dense leading-5 text-muted-foreground" title={target.cwd}>
                    <span class="shrink-0">{provider} ·</span>
                    <MiddleTruncate value={abbreviateHome(target.cwd)} />
                  </div>
                </div>
              </div>
              <div class="ml-auto flex shrink-0 items-center justify-end gap-2">
                {#if issue.status !== "disabled"}
                  <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11"
                    aria-label="Sign in to {target.server} for {provider} in {target.cwd}"
                    onclick={() => agentAuthStore.start(serverId, "settings-mcp", target, target.server)}>Sign in</Button>
                {/if}
                <Button variant="ghost" size="sm" class="text-workspace-chrome text-muted-foreground pointer-coarse:min-h-11"
                  aria-label="{action} {target.server} for {provider} in {target.cwd}"
                  onclick={() => toggle(serverId, issue)}>{action}</Button>
              </div>
            </li>
          {/each}
        </ul>
      {/snippet}
    </McpBulkList>
    <p class="pt-3 text-chrome-dense text-muted-foreground">
      {kind === "disabled"
        ? "Solus skips these servers in the listed folder. The agent’s configuration stays unchanged."
        : "Disable a server to skip it in the listed folder. The agent’s configuration stays unchanged."}
    </p>
  </section>
{/each}
{#if kind === "issues" && agentAuthStore.flow?.sessionId === "settings-mcp"}
  <AgentAuthCard />
{/if}
