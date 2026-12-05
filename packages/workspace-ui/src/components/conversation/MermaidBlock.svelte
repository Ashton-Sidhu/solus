<script lang="ts">
  import {
    Check as CheckIcon,
    Code as CodeIcon,
    Copy as CopyIcon,
    Play as PlayIcon,
  } from "@lucide/svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as TooltipUI from "@solus/workspace-ui/components/ui/tooltip";
  import SandboxFrame from "../artifact/SandboxFrame.svelte";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import { getHtmlBlockOrigin } from "./lib/html-block-origin";
  import { nearViewport } from "../../lib/near-viewport";
  import { loadDiagramRenderer, mermaidDiagram, type Pele } from "./lib/mermaid-block";

  interface Props {
    text: string;
  }

  let { text }: Props = $props();

  const origin = getHtmlBlockOrigin();

  let renderer = $state.raw<{ pele: Pele; source: string } | null>(null);
  let loadFailed = $state(false);
  let renderError = $state<string | null>(null);
  let showSource = $state(false);
  let copied = $state(false);
  let isNearViewport = $state(false);

  $effect(() => {
    if (!isNearViewport) return;
    const source = text;
    let active = true;
    void loadDiagramRenderer(source).then((pele) => {
      if (!active) return;
      renderer = pele ? { pele, source } : null;
      loadFailed = !pele;
    });
    return () => { active = false; };
  });

  const isDiagramShown = $derived(!!renderer && !showSource && renderError === null);
  const errorMessage = $derived(renderError ?? (loadFailed ? "The diagram renderer did not load." : null));

  async function copySource() {
    try {
      await navigator.clipboard.writeText(text.replace(/\n$/, ""));
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {}
    requestInputFocus();
  }

  function toggleSource() {
    showSource = !showSource;
    requestInputFocus();
  }
</script>

{#snippet action(label: string, testId: string, onclick: () => void, icon: typeof CodeIcon)}
  {@const Icon = icon}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        <button
          {...tooltipProps}
          type="button"
          class="artifact-action"
          data-testid={testId}
          aria-label={label}
          {onclick}
        >
          <Icon size={14} />
        </button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content value={label} />
  </TooltipUI.Root>
{/snippet}

{#if renderer && !showSource}
  <div
    class="my-2 {origin ? 'w-full' : ''}"
    hidden={!isDiagramShown}
    data-testid="mermaid-block"
    data-conversation-preview={origin ? true : undefined}
  >
    <SandboxFrame>
      <div
        class="flex w-full justify-center overflow-auto rounded-2xl border border-(--solus-tool-border) bg-(--solus-container-bg) px-6 py-7"
        use:mermaidDiagram={{
          pele: renderer.pele,
          source: renderer.source,
          onRender: () => (renderError = null),
          onError: (message) => (renderError = message),
        }}
      ></div>
      {#snippet actions()}
        {@render action("Show source", "mermaid-block-source", toggleSource, CodeIcon)}
        {@render action(copied ? "Copied" : "Copy source", "mermaid-block-copy", copySource, copied ? CheckIcon : CopyIcon)}
      {/snippet}
    </SandboxFrame>
  </div>
{/if}
{#if !isDiagramShown}
  <div class="my-2" data-testid="mermaid-block-source" use:nearViewport={() => (isNearViewport = true)}>
    <CodeBlock {text} lang="mermaid">
      {#snippet actions()}
        {#if renderer && renderError === null}
          <button type="button" class="solus-code-action" data-testid="mermaid-block-diagram" onclick={toggleSource}>
            <PlayIcon size={11} />
            Diagram
          </button>
        {/if}
      {/snippet}
    </CodeBlock>
    {#if errorMessage}
      <p class="mt-1.5 text-xs leading-snug text-destructive" role="alert" data-testid="mermaid-block-error">{errorMessage}</p>
    {/if}
  </div>
{/if}
