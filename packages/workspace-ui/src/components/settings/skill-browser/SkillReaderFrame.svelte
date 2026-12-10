<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronLeft, ExternalLink } from "@lucide/svelte";
  import { localApi } from "@solus/client-core/local-api";
  import GithubMarkdown from "../../github-markdown/GithubMarkdown.svelte";
  import { Button } from "../../ui/button";
  import type { SkillPreviewState } from "./skill-previews.svelte";

  interface Props {
    skillId: string;
    name: string;
    preview: SkillPreviewState;
    notice: { text: string; action?: { label: string; run: () => void } } | null;
    source: { url: string; label: string } | null;
    backLabel: string;
    action: Snippet;
    facts: Snippet;
    callout?: Snippet;
    onback: () => void;
  }

  let { skillId, name, preview, notice, source, backLabel, action, facts, callout, onback }: Props = $props();

  const skeletonWidths = ["w-2/5", "w-full", "w-11/12", "w-3/5", "w-1/3", "w-full", "w-4/5"];

  function openLinksOutside(node: HTMLElement) {
    const open = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link) return;
      event.preventDefault();
      if (URL.canParse(link.getAttribute("href") ?? "")) void localApi.openExternal(link.href);
    };
    node.addEventListener("click", open);
    return () => node.removeEventListener("click", open);
  }
</script>

<div class="pointer-events-none absolute inset-x-4 top-4 z-2 flex items-center justify-between">
  <button type="button" class="pointer-events-auto flex h-10 cursor-pointer items-center gap-1 rounded-full border border-(--hairline) bg-background pr-4 pl-2.5 text-workspace-chrome text-foreground shadow-[0_8px_24px_-16px_rgb(0_0_0/0.12)] dark:shadow-none outline-none focus-visible:ring-2 focus-visible:ring-ring/50 @min-[44rem]/skill-page:hidden pointer-coarse:h-11"
    onclick={onback} title="{backLabel} (Esc)"><ChevronLeft size={16} aria-hidden="true" />{backLabel}</button>
  <div class={["pointer-events-auto ml-auto flex h-10 items-center rounded-full border border-(--hairline) bg-background text-workspace-chrome shadow-[0_8px_24px_-16px_rgb(0_0_0/0.12)] dark:shadow-none pointer-coarse:h-11", source && "pr-1"]}>
    {@render action()}
    {#if source}
      <span class="h-4 w-px bg-(--solus-container-border)" aria-hidden="true"></span>
      <Button variant="ghost" size="icon-sm" class="ml-1 rounded-full text-muted-foreground pointer-coarse:tap-area" onclick={() => localApi.openExternal(source.url)}
        aria-label="Open {name} on {source.label}" title="Open on {source.label}"><ExternalLink size={14} /></Button>
    {/if}
  </div>
</div>

{#key skillId}
  <div class="h-full overflow-y-auto overscroll-contain px-9 pt-7 pb-24 @max-[44rem]/skill-page:px-5 @max-[44rem]/skill-page:pt-18" data-testid="skill-reader">
    <header class="flex flex-col gap-1 pr-44 @max-[44rem]/skill-page:pr-0">
      <h3 class="m-0 text-[1.375rem] leading-7 font-semibold tracking-[-0.018em] [overflow-wrap:anywhere] text-foreground">{name}</h3>
      {@render facts()}
      {#if preview.kind === "ready" && preview.preview.compatibility}
        <p class="m-0 text-pretty text-[13px] leading-5 text-foreground">Requires {preview.preview.compatibility}</p>
      {/if}
    </header>

    {@render callout?.()}

    <div class="mt-6">
      {#if notice}
        <div class="flex max-w-md flex-col items-start gap-3" role="status">
          <p class="m-0 text-pretty text-sm leading-5.5 text-muted-foreground [overflow-wrap:anywhere]">{notice.text}</p>
          {#if notice.action}
            <Button variant="outline" size="sm" class="pointer-coarse:min-h-11" onclick={notice.action.run}>{notice.action.label}</Button>
          {/if}
        </div>
      {:else if preview.kind === "ready"}
        <div class="prose max-w-[46rem] min-w-0 text-sm leading-5.5 [&_a:not([href*=':'])]:pointer-events-none [&_a:not([href*=':'])]:text-inherit!" {@attach openLinksOutside}>
          <GithubMarkdown source={preview.preview.markdown} baseUrl={preview.preview.baseUrl ?? undefined} />
        </div>
      {:else}
        <div class="flex flex-col gap-3.5" role="status" aria-label="Loading {name}">
          {#each skeletonWidths as width, index (index)}<span class="h-3 rounded-md bg-(--wash-2) {width}"></span>{/each}
        </div>
      {/if}
    </div>
  </div>
{/key}
