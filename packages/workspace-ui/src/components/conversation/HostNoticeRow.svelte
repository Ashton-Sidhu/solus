<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
  import type { Message } from "@solus/contracts/types";
  import ActivityRow from "./ActivityRow.svelte";
  import { getTranscriptDisclosure } from "./lib/transcript-disclosure.svelte";
  import { markdownSanitizeUrl } from "../../lib/markdownSanitize";
  import { sessionUrlExtensions } from "./lib/markdown-extensions";
  import MarkdownLink from "./MarkdownLink.svelte";
  import MarkdownText from "./MarkdownText.svelte";
  import CodeSpan from "../ui/CodeSpan.svelte";
  import * as TooltipUI from "../ui/tooltip";

  interface Props {
    message: Message;
    label: string;
    summary: string;
    marks?: Snippet;
    tooltip?: string;
    attention?: boolean;
    glyph: Snippet;
    detail?: Snippet;
    skipMotion?: boolean;
    testid?: string;
  }
  let { message, label, summary, marks, tooltip, attention = false, glyph, detail, skipMotion = false, testid }: Props = $props();

  const markdownRenderers = { link: MarkdownLink, codespan: CodeSpan, rawtext: MarkdownText };

  const disclosure = getTranscriptDisclosure();
  const view = $derived(disclosure.forKey(`notice:${message.id}`));

  function toggle(): void {
    view.expanded = !view.expanded;
  }

  let tooltipOpen = $state(false);
  function showOnKeyboardFocus(event: FocusEvent): void {
    if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) tooltipOpen = true;
  }
</script>

{#snippet summaryText()}{#if marks}{@render marks()}{:else}{summary}{/if}{/snippet}

{#snippet body()}
  <div class="py-1 select-text" data-conversation-message-content data-conversation-message-id={message.id}>
    {#if detail}
      {@render detail()}
    {:else}
      <div class="prose prose-user">
        <SvelteMarkdown source={message.content} renderers={markdownRenderers} extensions={sessionUrlExtensions(message.content)} sanitizeUrl={markdownSanitizeUrl} />
      </div>
    {/if}
  </div>
{/snippet}

{#snippet host(triggerProps: HTMLAttributes<HTMLDivElement>)}
<div
  {...triggerProps}
  class="{skipMotion ? '' : 'animate-msg-in-up'}"
  data-testid={testid}
  data-nav-msg-id={message.id}
>
  <ActivityRow
    expanded={view.expanded}
    onToggle={toggle}
    target={view.expanded || !summary ? undefined : summaryText}
    proseTarget
    glyphClass={attention ? "is-destructive" : ""}
    endAligned
    {glyph}
    detail={body}
  >
    {#snippet label()}{label}{/snippet}
  </ActivityRow>
</div>
{/snippet}

{#if tooltip}
  <TooltipUI.Root bind:open={tooltipOpen}>
    <TooltipUI.Trigger>
      {#snippet child({ props: tooltipProps })}
        {@render host({
          ...tooltipProps,
          tabindex: undefined,
          onfocusin: showOnKeyboardFocus,
          onfocusout: () => (tooltipOpen = false),
        })}
      {/snippet}
    </TooltipUI.Trigger>
    {#if !view.expanded}
      <TooltipUI.Content side="top" align="end" value={tooltip} />
    {/if}
  </TooltipUI.Root>
{:else}
  {@render host({})}
{/if}
