<script lang="ts">
  import type { ProjectSetup } from "@solus/contracts/shared-projects";
  import { projectListStore, type ProjectItem } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import { Textarea } from "../ui/textarea";
  import ProjectIssueBoardsEditor from "./ProjectIssueBoardsEditor.svelte";
  import ProjectMcpServersEditor from "./ProjectMcpServersEditor.svelte";
  import ProjectMcpServers from "./ProjectMcpServers.svelte";
  import { setupSummaries } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
  }
  let { item }: Props = $props();

  type SetupPart = "instructions" | "setupScript" | "mcpServers" | "issueBoards";
  let editing = $state<SetupPart | null>(null);
  let textDraft = $state("");
  let isSaving = $state(false);
  let problem = $state<string | null>(null);
  const summaries = $derived(setupSummaries(item.setup));
  const parts: { id: SetupPart; label: string }[] = [
    { id: "instructions", label: "Instructions" },
    { id: "setupScript", label: "Setup script" },
    { id: "mcpServers", label: "MCP servers" },
    { id: "issueBoards", label: "Issue boards" },
  ];

  function summaryOf(part: SetupPart): string {
    return summaries[part];
  }

  function edit(part: SetupPart) {
    problem = null;
    editing = part;
    textDraft = part === "instructions" ? item.setup.instructions : part === "setupScript" ? item.setup.setupScript : "";
  }

  async function save(change: Partial<ProjectSetup>) {
    isSaving = true;
    problem = null;
    try {
      const answer = await projectListStore.save(item, { setup: { ...$state.snapshot(item.setup), ...change } });
      if (answer.kind === "conflict") problem = answer.text;
      else editing = null;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Solus could not save the shared setup.";
    } finally {
      isSaving = false;
    }
  }
</script>

{#snippet textActions(part: SetupPart)}
  <div class="flex justify-end gap-2">
    <Button variant="ghost" size="sm" class="text-workspace-chrome" onclick={() => (editing = null)}>Cancel</Button>
    <Button size="sm" class="text-workspace-chrome" disabled={isSaving} onclick={() => void save(part === "instructions" ? { instructions: textDraft } : { setupScript: textDraft })}>
      {isSaving ? "Saving…" : "Save"}
    </Button>
  </div>
{/snippet}

<section class="flex flex-col gap-1" aria-labelledby="project-setup-heading">
  <div class="flex min-h-8 flex-col justify-center">
    <h2 id="project-setup-heading" class="m-0 text-workspace-chrome font-semibold text-foreground">Shared setup</h2>
    <p class="m-0 text-chrome-dense text-muted-foreground">Each session of this project gets this setup, for each person.</p>
  </div>
  <div class="-mx-2 flex flex-col">
    {#each parts as part (part.id)}
      <div class="flex flex-col gap-2 rounded-lg px-2 py-1.5 {editing === part.id ? 'bg-[var(--wash-1)] pb-3' : ''}">
        <div class="flex min-h-9 min-w-0 items-center gap-3">
          <div class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-workspace-chrome text-foreground">{part.label}</span>
            <span class="truncate text-chrome-dense text-muted-foreground" title={summaryOf(part.id)}>{summaryOf(part.id)}</span>
          </div>
          {#if item.canEdit && editing !== part.id}
            <Button variant="ghost" size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" aria-label="Edit {part.label}" onclick={() => edit(part.id)}>Edit</Button>
          {/if}
        </div>
        {#if part.id === "mcpServers" && editing !== part.id}
          <ProjectMcpServers servers={item.setup.mcpServers} codebase={item.codebase} />
        {/if}
        {#if editing === part.id}
          {#if part.id === "instructions"}
            <Textarea bind:value={textDraft} autofocus rows={10} class="min-h-40 text-workspace-chrome" placeholder="Tell each agent how this project works: the build, the tests, the rules." aria-label="Instructions" />
            {@render textActions(part.id)}
          {:else if part.id === "setupScript"}
            <Textarea bind:value={textDraft} autofocus rows={8} dictation={false} class="min-h-32 font-(family-name:--solus-code-font-family) text-workspace-chrome" placeholder="bun install" aria-label="Setup script" />
            <p class="m-0 text-chrome-dense text-muted-foreground">It runs in the project folder after Set up, and after Solus makes a worktree for a session. A failure gives a warning, and the session starts.</p>
            {@render textActions(part.id)}
          {:else if part.id === "mcpServers"}
            <ProjectMcpServersEditor servers={item.setup.mcpServers} {isSaving} onSave={(mcpServers) => void save({ mcpServers })} onCancel={() => (editing = null)} />
          {:else}
            <ProjectIssueBoardsEditor boards={item.setup.taskSources} {isSaving} onSave={(taskSources) => void save({ taskSources })} onCancel={() => (editing = null)} />
          {/if}
          {#if problem}<p class="m-0 text-chrome-dense text-destructive" role="alert">{problem}</p>{/if}
        {/if}
      </div>
    {/each}
  </div>
</section>
