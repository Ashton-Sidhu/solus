<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronDown } from "@lucide/svelte";
  import { ListSelectCheckbox, type ListSelection } from "../list-page";

  let {
    id, title, meta, preview, expandedPreview, time, timestamp, expanded, highlighted, unread, selection,
    glyph, children, trailing, automation, onToggle, oncontextmenu,
  }: {
    id: string;
    title: string;
    meta?: string;
    expandedPreview?: string;
    preview: string;
    time: string;
    timestamp?: string;
    expanded: boolean;
    highlighted: boolean;
    unread?: boolean;
    selection?: ListSelection;
    glyph: Snippet;
    children: Snippet;
    trailing?: Snippet;
    automation?: string;
    onToggle: () => void;
    oncontextmenu?: (event: MouseEvent) => void;
  } = $props();

  const subtitle = $derived(expanded ? expandedPreview : preview);
</script>

<li class="group @container/entry relative min-w-0 [--rail:7.25rem] @max-[36rem]:[--rail:2.75rem]" style:content-visibility="auto" style:contain-intrinsic-block-size="auto 76px" data-selected={highlighted} data-testid={automation ? "automation-row" : "notification-row"}>
  <span class="absolute top-0 bottom-0 left-(--rail) w-px bg-border group-first:top-6 group-last:bottom-auto group-last:h-6 group-only:hidden" aria-hidden="true"></span>
  <div class="relative flex items-start rounded-lg {selection?.has(id) || (highlighted && !expanded) ? 'bg-[var(--wash-3)]' : 'hover:bg-[var(--wash-1)]'}">
    {#if selection}
      <ListSelectCheckbox {selection} {id} noun={title} class="absolute top-[18px] left-3 z-10 transition-none aria-[pressed=false]:ring-1 aria-[pressed=false]:ring-inset aria-[pressed=false]:ring-border" />
    {/if}
    <button
      type="button" data-list-row data-automation={automation}
      class="relative flex min-w-0 flex-1 cursor-pointer items-start overflow-hidden rounded-lg py-4 pr-1 pl-[calc(var(--rail)+1.5rem)] text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @max-[36rem]/entry:pl-[calc(var(--rail)+1rem)]"
      aria-expanded={expanded}
      {oncontextmenu}
      onclick={(event) => {
        if (selection && (selection.active || event.shiftKey)) selection.toggle(id, event);
        else onToggle();
      }}
    >
      <span class="absolute left-(--rail) grid size-7 -translate-x-1/2 -translate-y-1 place-items-center rounded-full bg-background">{@render glyph()}</span>
      <span class="flex min-w-0 flex-1 flex-col gap-1">
        <span class="flex min-w-0 items-start gap-2 leading-5 @max-[36rem]/entry:flex-wrap @max-[36rem]/entry:gap-y-0.5">
          <span class="min-w-0 text-workspace-chrome text-foreground {unread && !expanded ? 'font-semibold' : expanded || automation ? 'font-medium' : 'font-normal'} {expanded ? 'break-words @max-[17rem]/entry:basis-full' : 'truncate'} @max-[36rem]/entry:flex-1">
            {title}{#if unread}<span class="sr-only"> Unread</span>{/if}
          </span>
          {#if meta}
            <span class="min-w-0 truncate text-chrome-dense font-normal text-muted-foreground @max-[36rem]/entry:order-last @max-[36rem]/entry:basis-full" title={meta}>{meta}</span>
          {/if}
          <span class="shrink-0 text-xs leading-5 whitespace-nowrap text-muted-foreground tabular-nums @min-[36rem]/entry:absolute @min-[36rem]/entry:right-[calc(100%-var(--rail)+1.25rem)]" title={timestamp}>{time}</span>
        </span>
        {#if subtitle}
          <span class="text-chrome-dense leading-5 {trailing && !automation ? '@max-[36rem]/entry:pr-20' : ''} {expanded ? 'break-words' : 'truncate'} {automation ? 'text-(--solus-text-secondary)' : 'text-muted-foreground'}">{subtitle}</span>
        {/if}
      </span>
      {#if expanded || automation}
        <ChevronDown size={16} class="mt-0.5 ml-2 shrink-0 text-muted-foreground {expanded ? 'rotate-180' : ''}" />
      {/if}
    </button>
    {#if trailing}
      <div class="mt-3 mr-2 shrink-0 {automation ? '' : '@max-[36rem]/entry:absolute @max-[36rem]/entry:right-0 @max-[36rem]/entry:bottom-2'}">
        {@render trailing()}
      </div>
    {/if}
  </div>
  <div class="mr-1 ml-[calc(var(--rail)+1.5rem)] min-w-0 border-b border-border/70 group-last:border-transparent @max-[36rem]/entry:ml-[calc(var(--rail)+1rem)]">
    {#if expanded}<div class="flex min-w-0 flex-col gap-3 pb-5">{@render children()}</div>{/if}
  </div>
</li>
