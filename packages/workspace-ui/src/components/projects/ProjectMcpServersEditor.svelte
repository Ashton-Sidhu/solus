<script lang="ts">
  import { untrack } from "svelte";
  import { X as RemoveIcon } from "@lucide/svelte";
  import type { ProjectMcpServer } from "@solus/contracts/shared-projects";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { EMPTY_MCP_SERVER_DRAFT, mcpServerDetail, mcpServerOf, type McpServerDraft } from "./lib/mcp-server-draft";

  interface Props {
    servers: ProjectMcpServer[];
    isSaving: boolean;
    onSave: (servers: ProjectMcpServer[]) => void;
    onCancel: () => void;
  }
  let { servers, isSaving, onSave, onCancel }: Props = $props();

  const fieldId = $props.id();
  let held = $state<ProjectMcpServer[]>(untrack(() => structuredClone($state.snapshot(servers))));
  let draft = $state<McpServerDraft>({ ...EMPTY_MCP_SERVER_DRAFT });
  let problem = $state<string | null>(null);

  function add() {
    const answer = mcpServerOf(draft, held);
    if ("problem" in answer) {
      problem = answer.problem;
      return;
    }
    held.push(answer.server);
    draft = { ...EMPTY_MCP_SERVER_DRAFT };
    problem = null;
  }
</script>

<div class="flex flex-col gap-3">
  {#if held.length === 0}
    <p class="m-0 text-chrome-dense text-muted-foreground">No MCP servers. Add one below.</p>
  {:else}
    <div class="-mx-2 flex flex-col">
      {#each held as server, index (server.name)}
        <div class="group/server flex min-h-10 min-w-0 items-center gap-3 rounded-lg px-2 hover:bg-[var(--wash-1)]">
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-workspace-chrome text-foreground">{server.name}</span>
            <span class="truncate text-chrome-dense text-muted-foreground" title={mcpServerDetail(server)}>{mcpServerDetail(server)}</span>
          </div>
          <Button variant="ghost" size="icon-sm" class="opacity-0 group-hover/server:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 pointer-coarse:size-11" aria-label="Remove {server.name}" onclick={() => held.splice(index, 1)}>
            <RemoveIcon size={16} aria-hidden="true" />
          </Button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center gap-2">
      <Input bind:value={draft.name} class="h-8 w-40 text-workspace-chrome" placeholder="Name" aria-label="Server name" />
      <div class="flex items-center gap-1" role="radiogroup" aria-label="Server kind">
        {#each [{ value: "url", label: "URL" }, { value: "command", label: "Command" }] as kind (kind.value)}
          <button
            type="button"
            role="radio"
            aria-checked={draft.kind === kind.value}
            class="h-8 cursor-pointer rounded-md border-0 bg-transparent px-2 text-workspace-chrome text-muted-foreground hover:bg-[var(--wash-2)] focus-visible:outline-2 focus-visible:outline-ring aria-checked:bg-[var(--wash-2)] aria-checked:text-foreground"
            onclick={() => (draft.kind = kind.value === "url" ? "url" : "command")}
          >{kind.label}</button>
        {/each}
      </div>
    </div>
    <Input
      id="{fieldId}-target"
      bind:value={draft.target}
      class="h-8 text-workspace-chrome"
      placeholder={draft.kind === "url" ? "https://mcp.example.com/sse" : "npx -y @acme/mcp-server"}
      aria-label={draft.kind === "url" ? "Server URL" : "Command and its arguments"}
    />
    <Input
      bind:value={draft.variables}
      class="h-8 text-workspace-chrome"
      placeholder="Variables it needs, such as STRIPE_API_KEY"
      aria-label="Names of the variables"
      submitOn="enter"
      onSubmit={add}
    />
    <p class="m-0 text-chrome-dense text-muted-foreground">Write the names of the variables, not their values. Each person signs in with their own account.</p>
    {#if problem}<p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>{/if}
    <div>
      <Button variant="outline" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" onclick={add}>Add server</Button>
    </div>
  </div>

  <div class="flex justify-end gap-2">
    <Button variant="ghost" size="sm" class="text-workspace-chrome" onclick={onCancel}>Cancel</Button>
    <Button size="sm" class="text-workspace-chrome" disabled={isSaving} onclick={() => onSave($state.snapshot(held))}>{isSaving ? "Saving…" : "Save"}</Button>
  </div>
</div>
