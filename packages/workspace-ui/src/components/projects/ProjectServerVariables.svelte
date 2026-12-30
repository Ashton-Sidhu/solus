<script lang="ts">
  import { tick } from "svelte";
  import { Plus, X } from "@lucide/svelte";
  import { pastedVariables } from "../settings/lib/env-text";
  import type { EnvVariableRow } from "../settings/lib/mcp-env-rows.svelte";
  import { quietFieldClass } from "../settings/lib/quiet-field-styles";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import type { ProjectServerForm } from "./lib/project-server-form.svelte";

  interface Props {
    form: ProjectServerForm;
    hasSavedValues: boolean;
  }
  let { form, hasSavedValues }: Props = $props();

  const id = $props.id();
  const label = $derived(form.previous.kind === "url" ? "Headers" : "Variables");
  const kind = $derived(form.previous.kind === "url" ? "header" : "variable");
  const problem = $derived(form.problemOf("variables"));
  let addButton = $state<HTMLButtonElement | null>(null);

  async function focusName(row: EnvVariableRow | undefined) {
    await tick();
    (row ? document.getElementById(`${id}-${row.id}`) : addButton)?.focus();
  }

  function remove(index: number) {
    form.removeVariable(form.envRows[index].id);
    void focusName(form.envRows[Math.min(index, form.envRows.length - 1)]);
  }

  function onKeydown(event: KeyboardEvent, row: EnvVariableRow, index: number) {
    if (event.isComposing) return;
    if (event.key === "Backspace" && row.name === "") {
      event.preventDefault();
      form.removeVariable(row.id);
      void focusName(form.envRows[Math.max(index - 1, 0)]);
    }
  }

  function onPaste(event: ClipboardEvent, row: EnvVariableRow) {
    const variables = pastedVariables(event.clipboardData?.getData("text/plain") ?? "");
    if (!variables) return;
    event.preventDefault();
    form.pasteVariables(row.id, variables.map(({ name }) => ({ name, value: "" })));
  }

  function valueNote(name: string): string {
    return hasSavedValues && form.previous.variables.includes(name) ? "Your value is saved" : "Each person enters a value";
  }
</script>

<div class="mt-3 flex min-w-0 flex-col">
  <h3 id="{id}-label" class="m-0 pb-1 pl-7.5 text-[length:calc(var(--text-workspace-chrome)-0.0625rem)] font-medium text-(--solus-text-secondary)">{label}</h3>
  {#if form.envRows.length > 0}
    <ul class="m-0 flex list-none flex-col p-0" aria-labelledby="{id}-label">
      {#each form.envRows as row, index (row.id)}
        {@const rowProblem = form.rowProblem(row)}
        <li class="group/line flex min-w-0 flex-col border-b border-(--hairline) py-[0.1875rem] pl-5.5">
          <div class="flex min-w-0 items-start">
            <div class="flex min-w-0 flex-1 flex-wrap items-center">
              <Input id="{id}-{row.id}" bind:value={row.name} placeholder={kind === "header" ? "HEADER_NAME" : "API_KEY"} aria-label="Name of {kind} {index + 1}" autocomplete="off" spellcheck={false} dictation={false}
                disabled={form.isSaving} aria-invalid={rowProblem ? true : undefined} aria-describedby="{id}-note-{row.id}"
                onkeydown={(event: KeyboardEvent) => onKeydown(event, row, index)} onpaste={(event: ClipboardEvent) => onPaste(event, row)}
                class="{quietFieldClass} h-7.5 flex-[1_1_11rem] pointer-coarse:h-11" />
              {#if !rowProblem && row.name.trim()}<span id="{id}-note-{row.id}" class="max-w-full shrink-0 truncate px-2 leading-5 text-[length:calc(var(--text-workspace-chrome)-0.0625rem)] text-muted-foreground">{valueNote(row.name.trim())}</span>{/if}
            </div>
            <Button variant="ghost" size="icon-sm" class="ml-1 h-7.5 shrink-0 text-muted-foreground opacity-0 group-focus-within/line:opacity-100 group-hover/line:opacity-100 hover:text-destructive focus-visible:opacity-100 pointer-coarse:h-11 pointer-coarse:tap-area pointer-coarse:opacity-100"
              aria-label="Remove {row.name.trim() || `${kind} ${index + 1}`}" disabled={form.isSaving} onclick={() => remove(index)}><X size={14} /></Button>
          </div>
          {#if rowProblem}<p id="{id}-note-{row.id}" role="alert" class="m-0 px-2 pb-1 text-chrome-dense break-words text-(--solus-status-error)">{rowProblem}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}
  <div class="py-1 pl-5.5">
    <Button bind:ref={addButton} variant="ghost" size="sm" class="px-2! font-normal text-(--solus-text-secondary) pointer-coarse:min-h-11" disabled={form.isSaving} onclick={() => void focusName(form.addVariable())}>
      <Plus size={14} />Add {kind}
    </Button>
  </div>
  {#if problem}<p role="alert" class="m-0 pl-7.5 text-chrome-dense break-words text-(--solus-status-error)">{problem}</p>{/if}
</div>
