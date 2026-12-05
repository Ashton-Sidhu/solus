<script lang="ts">
  import { Copy as CopyIcon } from "@lucide/svelte";
  import { plainTerminalText, terminalLines } from "@solus/client-core/terminal-text";
  import { copyText, toasts } from "../../../lib/toasts";
  import { cn } from "../../../lib/tw";
  import { Button } from "../button";

  interface Props {
    output: string;
    label: string;
    truncated?: boolean;
    active?: boolean;
    copyable?: boolean;
    scroller?: HTMLElement | null;
    class?: string;
  }
  let {
    output,
    label,
    truncated = false,
    active = false,
    copyable = true,
    scroller = $bindable(null),
    class: className,
  }: Props = $props();

  const lines = $derived(output ? terminalLines(output) : []);

  async function copy(): Promise<void> {
    await copyText(plainTerminalText(output));
    toasts.success("Output copied");
  }
</script>

{#snippet cursor()}
  <span class="ml-px inline-block h-[1.1em] w-[0.55em] translate-y-[0.2em] bg-[var(--solus-terminal-fg)] opacity-70" aria-hidden="true"></span>
{/snippet}

<div class={cn("group/terminal relative min-h-0", className)} data-testid="terminal-output">
  <div
    bind:this={scroller}
    class="max-h-[inherit] overflow-auto rounded-lg bg-[var(--solus-terminal-bg)] px-[0.8125rem] py-3 font-mono text-tool-step leading-[1.6] text-[var(--solus-terminal-fg)] shadow-[shadow:0_0_0_0.03125rem_var(--solus-terminal-border)] selection:bg-[color:color-mix(in_oklch,var(--solus-terminal-fg)_20%,transparent)]"
    role="log"
    aria-label={label}
  >
    {#if truncated}<p class="m-0 text-[var(--solus-terminal-dim)]">… earlier output is not kept</p>{/if}
    {#if lines.length === 0}
      <p class="m-0 text-[var(--solus-terminal-dim)]">{active ? "Waiting for output" : "No output."}{#if active}{@render cursor()}{/if}</p>
    {:else}
      <pre class="m-0 break-words whitespace-pre-wrap">{#each lines as line, index (index)}<span
            class:text-[var(--solus-terminal-error)]={line.tone === "error"}
            class:text-[var(--solus-terminal-warning)]={line.tone === "warning"}
          >{#each line.spans as span, spanIndex (spanIndex)}<span
                class:font-semibold={span.bold}
                class:opacity-70={span.dim}
                style={span.color ? `color: var(--solus-terminal-${span.bright ? "bright-" : ""}${span.color})` : undefined}
              >{span.text}</span>{/each}</span>{#if index < lines.length - 1}{"\n"}{/if}{/each}{#if active}{@render cursor()}{/if}</pre>
    {/if}
  </div>
  {#if copyable && output}
    <Button
      size="icon-xs"
      variant="ghost"
      class="absolute top-1.5 right-1.5 text-[var(--solus-terminal-dim)] opacity-0 transition-opacity group-hover/terminal:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 hover:bg-[color:color-mix(in_oklch,var(--solus-terminal-fg)_10%,transparent)] hover:text-[var(--solus-terminal-fg)]"
      aria-label="Copy the output"
      title="Copy the output"
      onclick={copy}
    >
      <CopyIcon />
    </Button>
  {/if}
</div>
