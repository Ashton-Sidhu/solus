<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { Copy as CopyIcon, Check as CheckIcon } from "@lucide/svelte";
  import { highlightAfterPaint, loadCodeHighlighter, plainCodeLines, type CodeHighlighter } from "../../lib/code-highlight";
  import FileIcon from "./file-icon/FileIcon.svelte";
  import { codeLanguageFileName } from "./lib/code-language-file";

  interface Props {
    text: string;
    lang?: string;
    actions?: Snippet;
    rendered?: Snippet;
    showHeader?: boolean;
  }
  let { text, lang, actions, rendered, showHeader = true }: Props = $props();

  let code = $derived(text.replace(/\n$/, ""));

  let highlight = $state<CodeHighlighter | null>(null);
  let highlighted = $state.raw<string[]>(untrack(() => plainCodeLines(code)));

  $effect(() => {
    const language = lang;
    let active = true;
    highlight = null;
    if (language) {
      void loadCodeHighlighter(language).then((loaded) => {
        if (active && loaded) highlight = loaded;
      }).catch(() => {  });
    }
    return () => { active = false; };
  });

  let hasColours = false;
  $effect(() => {
    const next = highlight;
    const source = code;
    if (!next) {
      hasColours = false;
      highlighted = plainCodeLines(source);
      return;
    }
    if (hasColours) {
      highlighted = next(source);
      return;
    }
    return highlightAfterPaint(() => {
      highlighted = next(source);
      hasColours = true;
    });
  });

  let copied = $state(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {}
  }

  function edgeFade(node: HTMLElement) {
    const update = () => {
      node.classList.toggle("fade-l", node.scrollLeft > 1);
      node.classList.toggle(
        "fade-r",
        node.scrollLeft + node.clientWidth < node.scrollWidth - 1,
      );
    };
    node.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(node);
    return {
      destroy() {
        node.removeEventListener("scroll", update);
        ro.disconnect();
      },
    };
  }
</script>

<div
  class={showHeader ? "solus-code-block group/code" : "solus-code-block group/code !m-0 !rounded-none !shadow-none"}
  data-slot="code-block"
>
  {#if showHeader}
  <div class="solus-code-head">
    <span class="solus-code-lang inline-flex items-center gap-1.5"><FileIcon path={codeLanguageFileName(lang)} size={12} specificOnly />{lang || "text"}</span>
    {@render actions?.()}
    <button
      onclick={handleCopy}
      class="solus-code-copy"
      class:is-copied={copied}
      title="Copy code"
    >
      <span class="icon-swap">
        <CopyIcon
          size={11}
          style="position:absolute;transition:opacity 0.2s cubic-bezier(0.2,0,0,1),transform 0.2s cubic-bezier(0.2,0,0,1),filter 0.2s cubic-bezier(0.2,0,0,1);opacity:{copied
            ? 0
            : 1};transform:scale({copied ? 0.25 : 1});filter:blur({copied
            ? '0.25rem'
            : '0'})"
        />
        <CheckIcon
          size={11}
          style="transition:opacity 0.2s cubic-bezier(0.2,0,0,1),transform 0.2s cubic-bezier(0.2,0,0,1),filter 0.2s cubic-bezier(0.2,0,0,1);opacity:{copied
            ? 1
            : 0};transform:scale({copied ? 1 : 0.25});filter:blur({copied
            ? '0'
            : '0.25rem'})"
        />
      </span>
      <span class="solus-code-copy-label">{copied ? "Copied" : "Copy"}</span>
    </button>
  </div>
  {/if}
  {#if rendered}
    <div class="px-3.5 py-3 [&>:first-child]:mt-0 [&>:last-child]:mb-0" data-slot="code-block-rendered">
      {@render rendered()}
    </div>
  {:else}
  <div class="solus-code-body">
    <pre use:edgeFade><code class="highlights {lang ? `language-${lang}` : ''}">{#each highlighted as line, index (index)}<span class="code-line">{@html line}</span>{#if index < highlighted.length - 1}{"\n"}{/if}{/each}</code></pre>
  </div>
  {/if}
</div>
