<script lang="ts">
  /**
   * A command's line in its server card (docs/plans/mcp-first-class.md §7.7).
   * Reading, it shows each word the host starts in a tile of its own, the folder
   * it runs in, and how many variables it names. Editing, it is one field: the
   * line as plain text, with the folder and the variable names in chips that open
   * a popover each, and Cancel and Save as icons. Only an error has words below it.
   * The row owns the form, so the menu's Edit command opens the same editor.
   */
  import { Check, CircleAlert, Folder, House, LoaderCircle, Pencil, Terminal, Variable, X } from "@lucide/svelte";
  import type { Integration } from "@solus/contracts/integration-types";
  import { commandLineText } from "@solus/contracts/integrations/command-server";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import * as Popover from "../ui/popover";
  import * as Tooltip from "../ui/tooltip";
  import McpEnvVariables from "./McpEnvVariables.svelte";
  import { envNamesOf, type McpCommandForm } from "./lib/mcp-command.svelte";

  interface Props {
    integration: Integration;
    /** The open editor, or null while the line reads. */
    editor: McpCommandForm | null;
    /** The person may edit the command now. */
    canEdit: boolean;
    /** Why Edit is off, for a screen reader; null when it is on. */
    editBlockedReason: string | null;
    isOffline: boolean;
    onEdit: () => void;
    onCancel: () => void;
    onSave: () => void;
  }

  let { integration, editor, canEdit, editBlockedReason, isOffline, onEdit, onCancel, onSave }: Props = $props();

  let isFolderOpen = $state(false);
  let isVariablesOpen = $state(false);

  const idPrefix = $derived(`mcp-command-edit-${integration.id}`);
  const words = $derived(integration.launch ? [integration.launch.command, ...integration.launch.args] : []);
  const savedNames = $derived(envNamesOf(integration));
  const problem = $derived(editor
    ? editor.problemOf("line") ?? editor.lineProblem ?? editor.problemOf("cwd") ?? editor.problemOf("envNames") ?? editor.problemOf("form")
    : null);
  const isLocked = $derived(!!editor?.isSaving || isOffline);
</script>

{#snippet folderChip(folder: string, isSet: boolean)}
  <Folder size={14} class="shrink-0 {isSet ? 'text-(--solus-text-secondary)' : ''}" aria-hidden="true" />
  <span class="max-w-48 truncate font-mono {isSet ? 'text-foreground' : ''}">{folder || "~"}</span>
{/snippet}

{#if editor}
  <!-- Escape from the field closes the editor; a popover's Escape closes only the popover. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <form class="flex min-w-0 flex-col gap-2" onsubmit={(event) => { event.preventDefault(); onSave(); }}
    onkeydown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
    <div class="flex min-w-0 items-center gap-1.5">
      <div class="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg border bg-(--solus-form-input-bg) pr-1 pl-2.5 shadow-xs/5 transition-[border-color,box-shadow] duration-150 focus-within:ring-2 motion-reduce:transition-none pointer-coarse:h-11 {problem
        ? 'border-(--solus-status-error) focus-within:ring-[color:color-mix(in_srgb,var(--solus-status-error)_25%,transparent)]'
        : 'border-input focus-within:border-(--solus-accent) focus-within:ring-[color:color-mix(in_srgb,var(--solus-accent)_30%,transparent)]'} {isLocked ? 'opacity-70' : ''}">
        <Terminal size={14} class="shrink-0 text-muted-foreground" aria-hidden="true" />
        <!-- svelte-ignore a11y_autofocus -->
        <Input bare id="{idPrefix}-line" bind:value={editor.line} placeholder="npx -y @modelcontextprotocol/server-memory" aria-label="Command of {integration.name}"
          autocomplete="off" spellcheck={false} dictation={false} disabled={isLocked} autofocus aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${idPrefix}-problem` : undefined} class="min-w-0 flex-1 font-mono text-workspace-chrome" />

        <Popover.Root bind:open={isFolderOpen}>
          <Popover.Trigger>
            {#snippet child({ props })}
              <Button {...props} variant="ghost" size="xs" class="max-w-56 min-w-0 shrink-0 overflow-hidden font-normal text-muted-foreground pointer-coarse:min-h-11 {editor.cwd.trim() ? 'bg-muted' : ''}"
                disabled={isLocked} aria-label="Folder: {editor.cwd.trim() || 'home folder'}">
                {@render folderChip(editor.cwd.trim(), !!editor.cwd.trim())}
              </Button>
            {/snippet}
          </Popover.Trigger>
          <Popover.Content side="bottom" align="end" sideOffset={6} class="w-[min(20rem,calc(100vw-2rem))] gap-1.5 p-1.5 text-workspace-chrome lg:text-workspace-chrome" aria-label="Folder">
            <!-- Enter keeps the folder and closes the popover; the field's Save sends it. -->
            <div class="flex h-8 items-center gap-2 rounded-md border border-input px-2 focus-within:border-(--solus-accent) pointer-coarse:h-11">
              <Folder size={14} class="shrink-0 text-muted-foreground" aria-hidden="true" />
              <Input bare bind:value={editor.cwd} placeholder="~" aria-label="Folder on the host" autocomplete="off" spellcheck={false} dictation={false}
                aria-invalid={editor.problemOf("cwd") ? true : undefined}
                onkeydown={(event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); isFolderOpen = false; } }}
                class="min-w-0 flex-1 font-mono text-workspace-chrome" />
            </div>
            {#if editor.cwd.trim()}
              <Button variant="ghost" size="sm" class="justify-start font-normal text-(--solus-text-secondary) pointer-coarse:min-h-11"
                onclick={() => { editor.cwd = ""; isFolderOpen = false; }}><House size={14} /><span class="font-mono">~</span></Button>
            {/if}
          </Popover.Content>
        </Popover.Root>

        <Popover.Root bind:open={isVariablesOpen}>
          <Tooltip.Root>
            <Tooltip.Trigger>
              {#snippet child({ props: tooltipProps })}
                <Popover.Trigger {...tooltipProps}>
                  {#snippet child({ props })}
                    <Button {...props} variant="ghost" size="xs" class="shrink-0 font-normal text-muted-foreground pointer-coarse:min-h-11 {editor.names.length ? 'bg-muted text-foreground' : ''}"
                      disabled={isLocked} aria-label="Environment variables: {editor.names.length}">
                      <Variable size={14} class={editor.names.length ? "text-(--solus-text-secondary)" : ""} aria-hidden="true" />
                      {#if editor.names.length}<span class="tabular-nums">{editor.names.length}</span>{/if}
                    </Button>
                  {/snippet}
                </Popover.Trigger>
              {/snippet}
            </Tooltip.Trigger>
            <Tooltip.Content value="Environment variables" />
          </Tooltip.Root>
          <Popover.Content side="bottom" align="end" sideOffset={6} class="w-[min(26rem,calc(100vw-2rem))] p-2.5 text-workspace-chrome lg:text-workspace-chrome" aria-label="Environment variables">
            <McpEnvVariables form={editor} idPrefix="{idPrefix}-env" isCompact disabled={isLocked} />
          </Popover.Content>
        </Popover.Root>
      </div>

      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="icon-lg" class="shrink-0 text-(--solus-text-secondary) pointer-coarse:tap-area" aria-label="Cancel" disabled={!!editor.isSaving} onclick={onCancel}><X size={16} /></Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={{ label: "Cancel", shortcut: "Escape" }} />
      </Tooltip.Root>
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <!-- Saving stops the running command; its next use starts the new one. -->
            <Button {...props} type="submit" size="icon-lg" class="shrink-0 pointer-coarse:tap-area" aria-label={editor.isSaving ? "Saving" : "Save and stop the command"} disabled={isLocked}>
              {#if editor.isSaving}<LoaderCircle size={16} class="animate-spin motion-reduce:animate-none" />{:else}<Check size={16} />{/if}
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content value={{ label: "Save and stop the command", shortcut: "Enter" }} />
      </Tooltip.Root>
    </div>

    {#if problem}
      <p id="{idPrefix}-problem" role="alert" class="flex items-start gap-1.5 break-words text-chrome-dense text-(--solus-status-error)">
        <CircleAlert size={14} class="mt-px shrink-0" aria-hidden="true" />{problem}
      </p>
    {:else if editor.dropsSavedNames}
      <p class="flex items-start gap-1.5 text-chrome-dense text-(--solus-text-secondary)">
        <CircleAlert size={14} class="mt-px shrink-0" aria-hidden="true" />Saving removes the values saved for the names you took out.
      </p>
    {/if}
  </form>
{:else}
  <div class="flex min-w-0 items-start gap-1.5">
    <div class="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-muted/50 py-1.5 pr-2 pl-2.5 pointer-coarse:min-h-11">
      <Terminal size={14} class="shrink-0 text-muted-foreground" aria-hidden="true" />
      <!-- One tile for each word the host starts, so the split shows; no shell reads it (§7.4). -->
      <code class="flex min-w-0 flex-1 flex-wrap items-center gap-1 font-mono text-chrome-dense text-foreground">
        <span class="sr-only">{integration.launch ? commandLineText(integration.launch) : ""}</span>
        {#each words as word, index (index)}
          <span class="max-w-full truncate rounded bg-muted px-1 leading-5" aria-hidden="true">{word || " "}</span>
        {/each}
      </code>
      <span class="flex min-w-0 shrink-0 items-center gap-1.5 text-chrome-dense text-muted-foreground">
        <span class="sr-only">In</span>{@render folderChip(integration.launch?.cwd ?? "", false)}
      </span>
      {#if savedNames.length}
        <span class="flex shrink-0 items-center gap-1 text-chrome-dense text-muted-foreground" title={savedNames.join(", ")}>
          <Variable size={14} aria-hidden="true" /><span class="tabular-nums">{savedNames.length}</span><span class="sr-only">environment variables</span>
        </span>
      {/if}
    </div>
    <Tooltip.Root>
      <Tooltip.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="outline" size="icon-lg" class="shrink-0 pointer-coarse:tap-area" disabled={!canEdit}
            aria-label={editBlockedReason ? `Edit the command. ${editBlockedReason}` : "Edit the command"} onclick={onEdit}><Pencil size={14} /></Button>
        {/snippet}
      </Tooltip.Trigger>
      <Tooltip.Content value="Edit the command" />
    </Tooltip.Root>
  </div>
{/if}
