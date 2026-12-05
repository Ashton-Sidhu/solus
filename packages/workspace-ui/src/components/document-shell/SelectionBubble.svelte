<script lang="ts">
  import type { Editor } from "@tiptap/core";
  import { untrack } from "svelte";
  import { fly } from "svelte/transition";
  import {
    Bold as TextBIcon,
    Italic as TextItalicIcon,
    Code as CodeIcon,
    Link2 as LinkSimpleIcon,
    Sparkles as SparkleIcon,
    Copy as CopyIcon,
  } from "@lucide/svelte";
  import { Button } from "../ui/button";
  import { portal } from "../portal";
  import { runtime } from "../../contexts";
  import { selectionRect, clampedCentre } from "./lib/selection-bubble";
  import { formatComboText } from "../../lib/keybindings/match";

  interface Props {
    editor: Editor | null;
    readOnly?: boolean;
    onLink: () => void;
    onComment?: () => void;
    onAskSolus?: () => void;
  }

  let { editor, readOnly = false, onLink, onComment, onAskSolus }: Props = $props();

  const BUBBLE_WIDTH = 320;

  const usesTouchSelection = $derived(runtime.isTouchDevice);

  async function copySelection() {
    const state = editor?.state;
    if (!state) return;
    const { from, to } = state.selection;
    await navigator.clipboard?.writeText(state.doc.textBetween(from, to, "\n"));
  }

  let rect = $state<DOMRect | null>(null);
  let focused = $state(false);
  let stateVersion = $state(0);

  const open = $derived(!!editor && focused && !!rect);

  $effect(() => {
    const ed = editor;
    if (!ed) return;

    let pending = false;
    const sync = () => {
      pending = false;
      rect = selectionRect(ed);
      stateVersion++;
    };
    const schedule = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(sync);
    };
    const onFocus = () => {
      focused = true;
      schedule();
    };
    const onBlur = () => {
      requestAnimationFrame(() => {
        focused = ed.isFocused;
      });
    };

    ed.on("selectionUpdate", schedule);
    ed.on("transaction", schedule);
    ed.on("focus", onFocus);
    ed.on("blur", onBlur);
    focused = ed.isFocused;
    untrack(sync);

    return () => {
      ed.off("selectionUpdate", schedule);
      ed.off("transaction", schedule);
      ed.off("focus", onFocus);
      ed.off("blur", onBlur);
    };
  });

  function isActive(name: string): boolean {
    void stateVersion;
    return editor?.isActive(name) ?? false;
  }

  function run(action: (chain: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) {
    if (!editor) return;
    action(editor.chain().focus()).run();
  }

  function keepSelection(e: MouseEvent) {
    e.preventDefault();
  }
</script>

{#if open && rect}
  <div
    use:portal={document.body}
    data-solus-ui
    data-selection-bubble
    data-testid="selection-bubble"
    class="doc-bubble fixed z-[10001]"
    style="left:{clampedCentre(rect, BUBBLE_WIDTH)}px;top:{rect.top}px"
    transition:fly={{ y: 4, duration: 120, opacity: 0 }}
    class:doc-bubble--touch={usesTouchSelection}
  >
    {#if usesTouchSelection || readOnly}
      {#if onComment}
        <Button
          variant="ghost"
          size="sm"
          class="doc-bubble__comment text-(--solus-text-primary)"
          onmousedown={keepSelection}
          onclick={onComment}
          data-testid="bubble-comment"
        >
          <span class="doc-bubble__swatch" aria-hidden="true"></span>
          Comment
        </Button>
        <span class="doc-bubble__sep" aria-hidden="true"></span>
      {/if}
      {#if onAskSolus}
        <Button
          variant="ghost"
          size="sm"
          class="text-(--solus-text-primary)"
          onmousedown={keepSelection}
          onclick={onAskSolus}
          data-testid="bubble-ask-solus"
        >
          Suggest
        </Button>
        <span class="doc-bubble__sep" aria-hidden="true"></span>
      {/if}
      <Button
        variant="ghost"
        size="icon"
        class="text-(--solus-text-tertiary)"
        onmousedown={keepSelection}
        onclick={copySelection}
        aria-label="Copy selection"
      >
        <CopyIcon size={15} />
      </Button>
    {:else}
    <Button
      variant="ghost"
      size="icon-xs"
      class="text-(--solus-text-primary)"
      aria-pressed={isActive("bold")}
      data-on={isActive("bold") ? "" : undefined}
      onmousedown={keepSelection}
      onclick={() => run((c) => c.toggleBold())}
      title={`Bold (${formatComboText({ mod: true, code: "KeyB" })})`}
      aria-label="Bold"
    >
      <TextBIcon size={13} weight="bold" />
    </Button>
    <Button
      variant="ghost"
      size="icon-xs"
      class="text-(--solus-text-primary)"
      aria-pressed={isActive("italic")}
      data-on={isActive("italic") ? "" : undefined}
      onmousedown={keepSelection}
      onclick={() => run((c) => c.toggleItalic())}
      title={`Italic (${formatComboText({ mod: true, code: "KeyI" })})`}
      aria-label="Italic"
    >
      <TextItalicIcon size={13} />
    </Button>
    <Button
      variant="ghost"
      size="icon-xs"
      class="text-(--solus-text-primary)"
      aria-pressed={isActive("code")}
      data-on={isActive("code") ? "" : undefined}
      onmousedown={keepSelection}
      onclick={() => run((c) => c.toggleCode())}
      title="Inline code"
      aria-label="Inline code"
    >
      <CodeIcon size={13} />
    </Button>
    <Button
      variant="ghost"
      size="icon-xs"
      class="text-(--solus-text-primary)"
      aria-pressed={isActive("link")}
      data-on={isActive("link") ? "" : undefined}
      onmousedown={keepSelection}
      onclick={onLink}
      title={`Link (${formatComboText({ alt: true, shift: true, code: "KeyK" })})`}
      aria-label="Link"
    >
      <LinkSimpleIcon size={13} />
    </Button>

    {#if onComment || onAskSolus}
      <span class="doc-bubble__sep" aria-hidden="true"></span>
    {/if}

    {#if onComment}
      <Button
        variant="ghost"
        size="xs"
        class="doc-bubble__comment text-(--solus-text-primary)"
        onmousedown={keepSelection}
        onclick={onComment}
        data-testid="bubble-comment"
        title="Comment on selection"
      >
        <span class="doc-bubble__swatch" aria-hidden="true"></span>
        Comment
      </Button>
    {/if}
    {#if onAskSolus}
      <Button
        variant="ghost"
        size="xs"
        class="text-(--solus-accent) hover:bg-(--solus-accent-light) hover:text-(--solus-accent)"
        onmousedown={keepSelection}
        onclick={onAskSolus}
        data-testid="bubble-ask-solus"
        title="Ask Solus about this selection"
      >
        <SparkleIcon size={12} weight="fill" />
        Ask Solus
      </Button>
    {/if}
    {/if}
  </div>
{/if}

<style>
  .doc-bubble--touch {
    height: 2.75rem;
    padding: 0 0.25rem;
    border-radius: 624.9375rem;
    background: var(--card);
    box-shadow: var(--elev-lift);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }

  .doc-bubble {
    display: flex;
    align-items: center;
    gap: 0.125rem;
    padding: 0.3125rem;
    border-radius: 1rem;
    border: 0.0625rem solid var(--solus-popover-border);
    background: var(--solus-popover-bg);
    box-shadow: var(--solus-popover-shadow);
    backdrop-filter: blur(1.25rem) saturate(1.1);
    -webkit-backdrop-filter: blur(1.25rem) saturate(1.1);
    transform: translate(-50%, calc(-100% - 0.375rem));
    white-space: nowrap;
  }
  .doc-bubble__sep {
    width: 0.0625rem;
    height: 1rem;
    margin: 0 0.25rem;
    background: var(--solus-container-border);
  }
  .doc-bubble :global([data-on]) {
    background: var(--solus-accent-light);
    color: var(--solus-accent);
  }
  .doc-bubble :global(.doc-bubble__comment) {
    background: color-mix(in srgb, var(--solus-art-2) 30%, transparent);
  }
  .doc-bubble :global(.doc-bubble__comment:hover) {
    background: color-mix(in srgb, var(--solus-art-2) 42%, transparent);
  }
  .doc-bubble__swatch {
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 0.125rem;
    background: color-mix(in srgb, var(--solus-art-2) 75%, transparent);
  }
</style>
