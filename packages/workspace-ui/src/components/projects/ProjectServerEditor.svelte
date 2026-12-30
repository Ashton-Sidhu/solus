<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import McpArgumentRows from "../settings/McpArgumentRows.svelte";
  import { pasteCommandLine } from "../settings/lib/mcp-arguments.svelte";
  import { quietFieldClass } from "../settings/lib/quiet-field-styles";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import ProjectServerVariables from "./ProjectServerVariables.svelte";
  import type { ProjectServerForm } from "./lib/project-server-form.svelte";
  import type { ProjectSetupSaves } from "./lib/project-setup-saves.svelte";

  interface Props {
    form: ProjectServerForm;
    saves: ProjectSetupSaves;
    icon: Snippet;
    hasSavedValues: boolean;
    onClose: (serverName: string) => void;
  }
  let { form, saves, icon, hasSavedValues, onClose }: Props = $props();

  let element: HTMLFormElement;

  const idPrefix = $props.id();
  const isUrl = $derived(form.previous.kind === "url");

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (form.isSaving) return;
    if (await form.save(saves)) return onClose(form.server.name);
    await tick();
    element.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || form.isSaving) return;
    event.preventDefault();
    event.stopPropagation();
    onClose(form.previous.name);
  }
</script>

{#snippet problem(id: string, text: string | null)}
  {#if text}<p {id} role="alert" class="m-0 py-1 pl-7.5 text-chrome-dense break-words text-(--solus-status-error)">{text}</p>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
  bind:this={element}
  class="mb-4 flex min-w-0 flex-col"
  aria-label="Edit {form.previous.name}"
  data-testid="project-server-editor"
  onsubmit={save}
  onkeydown={onKeydown}
>
  <div class="flex min-h-9.5 min-w-0 items-center gap-2.5 pointer-coarse:min-h-11">
    <span class="inline-flex size-5 shrink-0 items-center justify-center" aria-hidden="true">{@render icon()}</span>
    <Input bare bind:value={form.name} aria-label="Name" autocomplete="off" spellcheck={false} dictation={false} disabled={form.isSaving}
      aria-invalid={form.problemOf("name") ? true : undefined} aria-describedby="{idPrefix}-name-problem"
      class="h-7 flex-1 rounded-none border-0 border-b border-(--hairline-strongest) bg-transparent p-0 text-workspace-chrome font-medium text-foreground focus-visible:border-(--solus-accent) aria-invalid:border-(--solus-status-error) pointer-coarse:h-11" />
    <div class="flex shrink-0 items-center gap-1">
      <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" disabled={form.isSaving} onclick={() => onClose(form.previous.name)}>Cancel</Button>
      <Button type="submit" size="sm" class="pointer-coarse:min-h-11" disabled={form.isSaving}>{form.isSaving ? "Saving…" : "Save"}</Button>
    </div>
  </div>
  {@render problem(`${idPrefix}-name-problem`, form.problemOf("name"))}
  {@render problem(`${idPrefix}-form-problem`, form.problemOf("form"))}

  <div class="mt-1.5 flex min-w-0 items-center border-b border-(--hairline) py-[0.1875rem] pr-8 pl-5.5">
    <label for="{idPrefix}-target" class="w-2/5 max-w-40 shrink-0 truncate px-2 text-[length:calc(var(--text-workspace-chrome)-0.0625rem)] text-muted-foreground">{isUrl ? "URL" : "Command"}</label>
    <!-- svelte-ignore a11y_autofocus -->
    {#if isUrl}
      <Input id="{idPrefix}-target" inputmode="url" bind:value={form.url} placeholder="https://mcp.example.com/mcp" autocomplete="off" spellcheck={false} dictation={false} autofocus
        disabled={form.isSaving} aria-invalid={form.problemOf("target") ? true : undefined} aria-describedby="{idPrefix}-target-problem" class="{quietFieldClass} h-7.5 flex-1 pointer-coarse:h-11" />
    {:else}
      <Input id="{idPrefix}-target" bind:value={form.command} placeholder="npx" autocomplete="off" spellcheck={false} dictation={false} autofocus
        onpaste={(event: ClipboardEvent) => pasteCommandLine(event, form)}
        disabled={form.isSaving} aria-invalid={form.problemOf("target") ? true : undefined} aria-describedby="{idPrefix}-target-problem" class="{quietFieldClass} h-7.5 flex-1 font-medium pointer-coarse:h-11" />
    {/if}
  </div>
  {@render problem(`${idPrefix}-target-problem`, form.problemOf("target"))}

  {#if !isUrl}<McpArgumentRows args={form.args} disabled={form.isSaving} />{/if}

  <ProjectServerVariables {form} {hasSavedValues} />

  {#if form.note}<p role="status" class="m-0 pt-2 pl-7.5 text-[length:calc(var(--text-workspace-chrome)-0.0625rem)] text-pretty text-muted-foreground">{form.note}</p>{/if}
</form>
