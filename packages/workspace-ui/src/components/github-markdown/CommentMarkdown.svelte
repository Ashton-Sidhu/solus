<script lang="ts">
  import { tick } from 'svelte'
  import GithubMarkdown from './GithubMarkdown.svelte'
  import { ChevronDown as ChevronDownIcon } from '@lucide/svelte'
  import type { MarkdownPolicy } from './lib/github-markdown'

  let { source, policy = 'remote', lineBreaks = false }: { source: string; policy?: MarkdownPolicy; lineBreaks?: boolean } = $props()

  const PREVIEW_HEIGHT = 240

  let expanded = $state(false)
  let contentHeight = $state(0)
  let frame = $state<HTMLDivElement>()
  const overflowing = $derived(contentHeight > PREVIEW_HEIGHT)
  const bodyId = $props.id()

  async function toggle() {
    expanded = !expanded
    if (expanded) return
    await tick()
    frame?.scrollIntoView({ block: 'nearest' })
  }
</script>

<div
  bind:this={frame}
  id={bodyId}
  class="relative {overflowing && !expanded ? 'max-h-[240px] overflow-hidden' : ''}"
  onfocusin={() => (expanded = true)}
>
  <div bind:clientHeight={contentHeight} class="prose">
    <GithubMarkdown {source} {policy} {lineBreaks} />
  </div>
  {#if overflowing && !expanded}
    <div
      class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-background to-transparent"
      aria-hidden="true"
    ></div>
  {/if}
</div>
{#if overflowing}
  <button
    type="button"
    class="mt-1.5 -ml-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border-0 bg-transparent px-1 text-workspace-chrome font-normal text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:tap-area"
    aria-expanded={expanded}
    aria-controls={bodyId}
    onclick={toggle}
  >
    {expanded ? 'Show less' : 'Show full comment'}
    <ChevronDownIcon
      size={13}
      class="shrink-0 opacity-70 transition-transform duration-150 motion-reduce:transition-none {expanded ? 'rotate-180' : ''}"
      aria-hidden="true"
    />
  </button>
{/if}
