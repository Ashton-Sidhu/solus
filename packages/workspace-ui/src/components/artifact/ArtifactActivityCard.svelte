<script lang="ts">
  import ContentSkeleton from "../ui/ContentSkeleton.svelte";
  import { LayoutTemplate as ArtifactIcon } from "@lucide/svelte";
  import { getSurfaceContext } from "../../contexts";
  import TranscriptCard from "../conversation/TranscriptCard.svelte";
  import ArtifactView from "./ArtifactView.svelte";

  interface Props {
    workId: string;
    title: string;
    via?: string;
    open: boolean;
    enabled: boolean;
    onToggle: () => void;
  }

  let { workId, title, via, open, enabled, onToggle }: Props = $props();

  const session = getSurfaceContext();
  const html = $derived(session.worksStore.savedWork(workId)?.content || null);

  $effect(() => {
    if (!open || !enabled) return;
    void session.worksStore.ensureContent(workId, "activity-artifact");
  });
</script>

{#snippet viaRail()}via {via}{/snippet}

<TranscriptCard
  {title}
  type="artifact"
  expanded={open}
  glyphClass="is-artifact"
  ariaLabel={open ? `Hide ${title}` : `Show ${title}`}
  secondaryActionLabel={`Open ${title} in split`}
  data-testid="artifact-activity-card"
  rail={via ? viaRail : undefined}
  skipMotion
  onOpen={onToggle}
  onOpenSecondary={() => session.openWork(workId)}
>
  {#snippet glyph()}<ArtifactIcon />{/snippet}
</TranscriptCard>

{#if open}
  <div class="mt-2" data-testid="artifact-activity-render">
    {#if !enabled}
      <div class="py-2 text-sm text-(--solus-text-tertiary)" role="status">Render paused while this page is hidden.</div>
    {:else if html}
      <ArtifactView artifact={{ kind: "html", html }} skipMotion />
    {:else}
      <ContentSkeleton label="Loading artifact" preview />
    {/if}
  </div>
{/if}
