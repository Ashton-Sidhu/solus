<script lang="ts">
  import type { Snippet } from "svelte";
  import { Check as CheckIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import SandboxFrame from "../artifact/SandboxFrame.svelte";
  import ArtifactRail from "../artifact/ArtifactRail.svelte";

  interface Props {
    contents: string;
    title: string;
  }

  let { contents, title }: Props = $props();

  const session = getWorkspaceContext();

  let saving = $state(false);
  let saved = $state<{ workId: string; title: string } | null>(null);

  async function saveAsArtifact() {
    if (saving || saved) return;
    saving = true;
    try {
      saved = await session.createArtifact(contents);
    } finally {
      saving = false;
      requestInputFocus();
    }
  }
</script>

<div class="min-h-0 flex-1 overflow-auto p-4" data-testid="html-file-preview">
  {#snippet rail(pill: Snippet<[Snippet]>, controls: Snippet<[Snippet]>)}
    {#if saved}
      <ArtifactRail workId={saved.workId} title={saved.title} {pill} {controls} />
    {/if}
  {/snippet}
  {#if !saved}
    <span class="sr-only">{title}</span>
  {/if}
  <SandboxFrame html={contents} header={saved ? rail : undefined}>
    {#snippet actions()}
      {#if !saved}
        <button
          type="button"
          class="artifact-action is-labelled"
          data-testid="html-file-save"
          disabled={saving}
          onclick={saveAsArtifact}
        >
          {saving ? "Saving…" : "Save as artifact"}
        </button>
      {:else}
        <span class="artifact-action is-labelled" aria-live="polite">
          <CheckIcon size={12} />
          Saved
        </span>
      {/if}
    {/snippet}
  </SandboxFrame>
</div>
