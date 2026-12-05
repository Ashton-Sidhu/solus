<script lang="ts">
  import type { ProjectSetup } from "@solus/contracts/shared-projects";
  import { projectListStore, type ProjectItem } from "../../contexts/project-list";
  import { Button } from "../ui/button";
  import { RowCard } from "../ui/row-card";
  import { formatComboText } from "../../lib/keybindings/match";
  import EditorField from "../code-editor/EditorField.svelte";
  import ProjectIssueBoardsEditor from "./ProjectIssueBoardsEditor.svelte";
  import ProjectMcpServersEditor from "./ProjectMcpServersEditor.svelte";
  import ProjectMcpServers from "./ProjectMcpServers.svelte";
  import { setupPreviews } from "./lib/project-view";

  interface Props {
    item: ProjectItem;
  }
  let { item }: Props = $props();

  type SetupPart = "instructions" | "setupScript" | "mcpServers" | "issueBoards";
  let editing = $state<SetupPart | null>(null);
  let textDraft = $state("");
  let isSaving = $state(false);
  let problem = $state<string | null>(null);
  const saveHint = `${formatComboText({ mod: true, code: "Enter" })} to save · Esc to cancel`;
  const previews = $derived(setupPreviews(item.setup));
  const parts: { id: SetupPart; label: string }[] = [
    { id: "instructions", label: "Instructions" },
    { id: "setupScript", label: "Setup script" },
    { id: "mcpServers", label: "MCP servers" },
    { id: "issueBoards", label: "Issue boards" },
  ];

  function edit(part: SetupPart) {
    problem = null;
    editing = part;
    textDraft = part === "instructions" ? item.setup.instructions : part === "setupScript" ? item.setup.setupScript : "";
  }

  function saveText(part: SetupPart) {
    if (isSaving) return;
    void save(part === "instructions" ? { instructions: textDraft } : { setupScript: textDraft });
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
  <div class="flex items-center gap-2">
    <span class="min-w-0 flex-1 truncate text-chrome-dense text-muted-foreground pointer-coarse:hidden">{saveHint}</span>
    <Button variant="ghost" size="sm" class="ml-auto text-workspace-chrome text-(--solus-text-secondary) pointer-coarse:min-h-11" onclick={() => (editing = null)}>Cancel</Button>
    <Button size="sm" class="text-workspace-chrome pointer-coarse:min-h-11" disabled={isSaving} onclick={() => saveText(part)}>
      {isSaving ? "Saving…" : "Save"}
    </Button>
  </div>
{/snippet}

<section class="flex flex-col gap-3" aria-labelledby="project-setup-heading">
  <div class="flex flex-col gap-0.5">
    <h2 id="project-setup-heading" class="m-0 text-[length:calc(var(--text-workspace-chrome)+1px)] font-semibold text-foreground">Shared setup</h2>
    <p class="m-0 text-[length:calc(var(--text-workspace-chrome)-1px)] text-muted-foreground">Each session of this project gets this setup, for each person.</p>
  </div>
  <RowCard>
    {#each parts as part (part.id)}
      {@const preview = previews[part.id]}
      <div class="flex min-w-0 flex-col gap-3 px-4 py-3.5">
        <div class="flex min-w-0 items-start gap-4 @max-[30rem]:flex-wrap @max-[30rem]:gap-y-1">
          <span class="w-36 shrink-0 text-workspace-chrome leading-5 font-medium text-foreground @max-[30rem]:w-full">{part.label}</span>
          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <p
              class={[
                "m-0 line-clamp-2 leading-5 break-words whitespace-pre-line",
                preview.isEmpty ? "text-muted-foreground" : "text-(--solus-text-secondary)",
                part.id === "setupScript" && !preview.isEmpty
                  ? "font-(family-name:--solus-code-font-family) text-chrome-dense"
                  : "text-[length:calc(var(--text-workspace-chrome)-1px)]",
              ]}
              title={preview.isEmpty ? undefined : preview.text}
            >{preview.text}</p>
            {#if part.id === "mcpServers" && editing !== part.id}
              <ProjectMcpServers servers={item.setup.mcpServers} codebase={item.codebase} />
            {/if}
          </div>
          {#if item.canEdit && editing !== part.id}
            <Button variant="ghost" size="xs" class="-my-0.5 -mr-2 text-[length:calc(var(--text-workspace-chrome)-1px)] font-normal text-muted-foreground hover:text-foreground pointer-coarse:min-h-11" aria-label="Edit {part.label}" onclick={() => edit(part.id)}>Edit</Button>
          {/if}
        </div>
        {#if editing === part.id}
          {#if part.id === "instructions"}
            <EditorField
              language="markdown"
              label="Instructions"
              value={textDraft}
              onChange={(next) => (textDraft = next)}
              autofocus
              placeholder="Tell each agent how this project works: the build, the tests, the rules."
              onSubmit={() => saveText(part.id)}
              onCancel={() => (editing = null)}
            />
            {@render textActions(part.id)}
          {:else if part.id === "setupScript"}
            <EditorField
              language="shell"
              label="Setup script"
              value={textDraft}
              onChange={(next) => (textDraft = next)}
              autofocus
              placeholder="bun install"
              onSubmit={() => saveText(part.id)}
              onCancel={() => (editing = null)}
            />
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
  </RowCard>
</section>
