<script lang="ts">
  import { untrack, type Snippet } from "svelte";
  import { Copy as CopyIcon, Check as CheckIcon } from "@lucide/svelte";
  import { highlightAfterPaint, loadCodeHighlighter, plainCodeLines, type CodeHighlighter } from "../../lib/code-highlight";
  import { syntaxThemes } from "../../lib/syntax-themes.svelte";
  import FileIcon from "./file-icon/FileIcon.svelte";
  import { codeLanguageFileName } from "./lib/code-language-file";

  interface Props {
    text: string;
    lang?: string;
    /** Actions the block's own content earns, shown in the head beside Copy:
     *  an html snippet's Render, a Markdown fence's Preview and Source. */
    actions?: Snippet;
    /** The content as it reads, shown in place of the code. Copy still
     *  copies the code. */
    rendered?: Snippet;
    /** A review card supplies its own file header. */
    showHeader?: boolean;
  }
  let { text, lang, actions, rendered, showHeader = true }: Props = $props();

  // Strip a single trailing newline so the block doesn't render an empty last line.
  let code = $derived(text.replace(/\n$/, ""));

  let highlight = $state<CodeHighlighter | null>(null);
  let highlighted = $state.raw<string[]>(untrack(() => plainCodeLines(code)));

  $effect(() => {
    const language = lang;
    let active = true;
    highlight = null;
    if (language) {
      void loadCodeHighlighter(language, syntaxThemes.light, syntaxThemes.dark).then((loaded) => {
        if (active && loaded) highlight = loaded;
      }).catch(() => { /* Plain escaped code remains readable if loading fails. */ });
    }
    return () => { active = false; };
  });

  // Each completed line keeps its DOM. Async tokenizer loading and source changes
  // invalidate only this block; theme switches use the token CSS variables.
  // The first colours wait for paint; a block that streams then stays live.
  // The wait is for the DOM, not the lexer: colouring 150 blocks in their first
  // render put the first frame at 602 ms instead of 165 ms, and every block
  // was coloured no sooner (tests/benchmarks/code-block.ts).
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

  // Toggle edge-fade overlays as the code scrolls horizontally. Lives as an
  // action (no $effect) so the listener is scoped to the scroll element.
  function edgeFade(node: HTMLElement) {
    const update = () => {
      node.classList.toggle("fade-l", node.scrollLeft > 1);
      node.classList.toggle(
        "fade-r",
        node.scrollLeft + node.clientWidth < node.scrollWidth - 1,
      );
    };
    // No read at mount: it forced a layout for each block as a transcript
    // mounted. The observer's first report comes after the frame's layout and
    // before it paints, so the fades are right in the first frame.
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
