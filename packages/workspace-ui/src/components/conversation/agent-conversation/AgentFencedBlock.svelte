<script lang="ts">
  import HtmlBlock from "../HtmlBlock.svelte";
  import {
    fenceIsSettled,
    fenceRenderMode,
    isHtmlFence,
  } from "../lib/html-block";
  import AgentCodeBlock from "./AgentCodeBlock.svelte";

  interface Props {
    text: string;
    lang?: string;
    raw?: string;
  }

  let { text, lang, raw }: Props = $props();

  const isBlock = $derived(
    isHtmlFence(lang) &&
      fenceIsSettled(raw) &&
      fenceRenderMode(lang, text) === "block",
  );
</script>

{#if isBlock}
  <HtmlBlock html={text} />
{:else}
  <AgentCodeBlock {text} {lang} />
{/if}
