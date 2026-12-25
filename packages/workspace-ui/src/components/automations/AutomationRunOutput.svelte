<script lang="ts">
  import { ChevronDown } from "@lucide/svelte";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import SettledMarkdown from "../conversation/SettledMarkdown.svelte";
  import { assistantMarkdownExtensions, assistantMarkdownOptions } from "../conversation/lib/assistant-markdown";
  import { setMarkdownImageContext } from "../conversation/lib/markdown-image";
  import { replyMarkdownRenderers } from "../conversation/lib/reply-markdown-renderers";
  import { setSessionLinkContext } from "../conversation/lib/session-link-context";
  import { Button } from "../ui/button";

  let { text, serverId, cwd }: { text: string; serverId?: string | null; cwd?: string } = $props();
  setSessionLinkContext(() => serverId ?? undefined);
  setMarkdownImageContext({
    cwd: () => cwd,
    serverId: () => serverId ?? undefined,
    ctx: () => undefined,
    api: () => undefined,
  });

  let preview: HTMLDivElement;
  let height = $state(0);
  let fullHeight = $state(0);
  let expanded = $state(false);
  const clipped = $derived(!expanded && height > 0 && fullHeight > height);

  function revealFocusedLink(event: FocusEvent) {
    if (!clipped || !(event.target instanceof HTMLElement)) return;
    if (event.target.getBoundingClientRect().bottom > preview.getBoundingClientRect().bottom - 48) expanded = true;
  }
</script>

<div class="w-full min-w-0">
  <div bind:this={preview} bind:clientHeight={height} onfocusin={revealFocusedLink}
    class={expanded ? "" : `max-h-[32rem] overflow-clip ${clipped ? "mask-b-from-[calc(100%-3rem)]" : ""}`}>
    <div bind:clientHeight={fullHeight} class="prose prose-transcript-main response-markdown flow-root min-w-0 wrap-anywhere [&>p]:max-w-[84ch]">
      <SettledMarkdown source={text} options={assistantMarkdownOptions} renderers={replyMarkdownRenderers}
        extensions={assistantMarkdownExtensions(text)} sanitizeUrl={markdownSanitizeUrl} />
    </div>
  </div>
  {#if clipped || expanded}
    <Button variant="ghost" size="sm" class="mt-1 -ml-2 text-muted-foreground" aria-expanded={expanded}
      onclick={() => {
        if (expanded) preview.scrollIntoView({ block: "start" });
        expanded = !expanded;
      }}>
      <ChevronDown class={expanded ? "rotate-180" : ""} />{expanded ? "Show less" : "Show full output"}
    </Button>
  {/if}
</div>
