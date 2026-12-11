<script lang="ts">
  import { X as CloseIcon } from "@lucide/svelte";
  import { Button } from "../../ui/button";
  import CopyButton from "../../ui/CopyButton.svelte";
  import { attributeRowsAsText, stepReading } from "../lib/attribute-rows";
  import { turnStatusMark } from "../lib/turn-status";
  import type { TurnStep } from "../lib/turn-steps";
  import TurnStatusMark from "../TurnStatusMark.svelte";
  import AttributeList from "./AttributeList.svelte";

  let { step, onClose }: { step: TurnStep; onClose: () => void } = $props();

  const reading = $derived(stepReading(step));
  const mark = $derived(turnStatusMark({ status: step.span.status, durationMs: step.span.durationMs }));
  const block = $derived([reading.command ? `$ ${reading.command}` : (reading.input ?? ""), reading.error ?? ""].filter(Boolean).join("\n"));

  function allText(): string {
    return [attributeRowsAsText(reading.rows), block, ...reading.thoughts].filter(Boolean).join("\n\n");
  }
</script>

<header class="flex h-8 shrink-0 items-center gap-2 px-5">
  <h2 class="min-w-0 truncate font-semibold {reading.isCommand ? 'font-mono text-insights-table' : 'text-workspace-chrome'}" title={step.title}>{reading.title}</h2>
  {#if mark}<TurnStatusMark {mark} />{/if}
  <span class="-mr-2 ml-auto flex shrink-0 items-center gap-0.5">
    <CopyButton getText={allText} title="Copy this step" iconOnly refocusInput={false} />
    <Button variant="ghost" size="icon" class="size-7 rounded-md text-muted-foreground hover:text-foreground pointer-coarse:tap-area" title="Close this step (Esc)" aria-label="Close this step" onclick={onClose}>
      <CloseIcon size={14} strokeWidth={1.75} aria-hidden="true" />
    </Button>
  </span>
</header>
<div class="min-h-0 flex-1 overflow-y-auto px-5 pt-1.5 pb-5 select-text" data-sb>
  <AttributeList rows={reading.rows} />
  {#if block}
    <pre class="mt-3.5 max-h-[28rem] overflow-auto rounded-xl bg-[var(--wash-2)] px-3.5 py-3 font-mono text-insights-chrome leading-[1.125rem] whitespace-pre-wrap [overflow-wrap:anywhere]" data-sb>{#if reading.command}$ {reading.command}{:else if reading.input}{reading.input}{/if}{#if reading.error}{"\n"}<span class="text-(--failure)">{reading.error}</span>{/if}</pre>
  {/if}
  {#each reading.thoughts as thought, index (index)}
    <p class="mt-3.5 text-insights-table leading-5 text-pretty whitespace-pre-wrap text-[color-mix(in_oklch,var(--foreground)_80%,transparent)]">{thought}</p>
  {/each}
</div>
