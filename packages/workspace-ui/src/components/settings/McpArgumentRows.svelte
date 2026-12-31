<script lang="ts">
  import { tick } from "svelte";
  import { GripVertical, Plus, X } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { Textarea } from "../ui/textarea";
  import { argumentReorder } from "./lib/argument-reorder";
  import type { ArgumentLine, ArgumentRow, McpArguments } from "./lib/mcp-arguments.svelte";
  import { quietFieldClass } from "./lib/quiet-field-styles";

  interface Props {
    args: McpArguments;
    disabled?: boolean;
  }

  let { args, disabled = false }: Props = $props();

  let element: HTMLElement;
  let addButton = $state<HTMLButtonElement | null>(null);

  async function focusRow(rowId: number | null, caret?: number) {
    await tick();
    const field = element.querySelector<HTMLTextAreaElement>(`[data-argument="${rowId}"] textarea`);
    if (!field) return addButton?.focus();
    field.focus();
    field.setSelectionRange(caret ?? field.value.length, caret ?? field.value.length);
  }

  function onKeydown(event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }, row: ArgumentRow) {
    if (event.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) element.closest("form")?.requestSubmit();
      else void focusRow(args.rowAfter(row.id));
    } else if (event.key === "Backspace" && row.text === "") {
      event.preventDefault();
      void focusRow(args.remove(row.id));
    } else if (event.altKey && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const caret = event.currentTarget.selectionStart;
      args.stepLine(row.id, event.key === "ArrowUp" ? -1 : 1);
      void focusRow(row.id, caret);
    }
  }

  function onPaste(event: ClipboardEvent & { currentTarget: HTMLTextAreaElement }, row: ArgumentRow) {
    const { selectionStart, selectionEnd } = event.currentTarget;
    const last = args.pasteLines(row.id, selectionStart, selectionEnd, event.clipboardData?.getData("text/plain") ?? "");
    if (last === null) return;
    event.preventDefault();
    void focusRow(last);
  }

  function nameOf(line: ArgumentLine): string {
    return line.first.text || `argument ${line.number}`;
  }
</script>

{#snippet field(row: ArgumentRow, label: string, hint: string)}
  <Textarea bind:value={row.text} aria-label={label} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" placeholder={hint} dictation={false}
    autocomplete="off" autocapitalize="off" spellcheck={false} {disabled}
    onkeydown={(event) => onKeydown(event, row)} onpaste={(event) => onPaste(event, row)}
    class="{quietFieldClass} block max-h-40 min-h-7.5 py-1 leading-5! [overflow-wrap:anywhere] placeholder:font-(family-name:--solus-font-family) placeholder:text-[length:inherit]! placeholder:leading-5! placeholder:italic pointer-coarse:min-h-11 pointer-coarse:py-3" />
{/snippet}

<div class="flex min-w-0 flex-col" bind:this={element}>
  {#if args.lines.length > 0}
    <ol class="m-0 flex list-none flex-col p-0" aria-label="Arguments" {@attach (list) => argumentReorder(list, args)}>
      {#each args.lines as line (line.id)}
        <li class="group/line relative flex min-w-0 items-start border-b border-(--hairline) py-[0.1875rem] data-reorder-dragging:rounded-lg data-reorder-dragging:bg-(--solus-menu-bg) data-reorder-landing:rounded-lg data-reorder-landing:bg-(--solus-menu-bg)" data-argument-line={line.id}>
          <button type="button" tabindex="-1" data-argument-handle {disabled} aria-label="Move {nameOf(line)}" title="Drag to move, or press Alt+Up or Alt+Down in the row"
            class="flex h-7.5 w-5.5 shrink-0 cursor-grab touch-none items-center border-0 bg-transparent p-0 text-muted-foreground opacity-0 group-focus-within/line:opacity-100 group-hover/line:opacity-100 disabled:pointer-events-none pointer-coarse:h-11 pointer-coarse:opacity-100">
            <GripVertical size={14} aria-hidden="true" />
          </button>
          <div class={line.value ? "w-2/5 max-w-40 min-w-0 shrink-0 text-muted-foreground" : "min-w-0 flex-1"} data-argument={line.id}>
            {@render field(line.first, `Argument ${line.number}`, line.first.keepsEmpty ? "Empty" : "Argument")}
          </div>
          {#if line.value}
            <div class="min-w-0 flex-1" data-argument={line.value.id}>
              {@render field(line.value, `Argument ${line.number + 1}, after ${nameOf(line)}`, line.value.keepsEmpty ? "Empty" : "Value")}
            </div>
          {/if}
          <Button variant="ghost" size="icon-sm" class="ml-1 h-7.5 shrink-0 text-muted-foreground opacity-0 group-focus-within/line:opacity-100 group-hover/line:opacity-100 hover:text-destructive focus-visible:opacity-100 pointer-coarse:h-11 pointer-coarse:tap-area pointer-coarse:opacity-100"
            aria-label="Remove {nameOf(line)}" {disabled} onclick={() => void focusRow(args.removeLine(line.id))}><X size={14} /></Button>
        </li>
      {/each}
    </ol>
  {/if}
  <div class="py-1 pl-5.5">
    <Button bind:ref={addButton} variant="ghost" size="sm" class="px-2! font-normal text-(--solus-text-secondary) pointer-coarse:min-h-11" {disabled} onclick={() => void focusRow(args.add())}>
      <Plus size={14} />Add argument
    </Button>
  </div>
</div>
