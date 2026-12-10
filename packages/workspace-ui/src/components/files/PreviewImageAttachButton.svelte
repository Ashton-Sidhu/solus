<script lang="ts">
  import { onDestroy } from "svelte";
  import { Paperclip } from "@lucide/svelte";
  import { getWorkspaceContext, hasWorkspaceContext } from "../../contexts";
  import type { HostMediaRequest } from "../../lib/host-media-url.svelte";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { attachPreviewImage } from "./lib/attach-preview-image";

  let { src, name, hostRequest }: {
    src: string | null;
    name: string;
    hostRequest: HostMediaRequest | null;
  } = $props();

  const workspace = hasWorkspaceContext() ? getWorkspaceContext() : undefined;
  const sourceId = $derived(workspace?.focusedSourceId);
  let pending = $state<AbortController | null>(null);
  onDestroy(() => pending?.abort());

  async function attach() {
    if (!src || !workspace || !sourceId || pending) return;
    const controller = new AbortController();
    pending = controller;
    try {
      await attachPreviewImage(workspace, sourceId, { src, name, hostRequest }, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        toasts.error("Could not add the image to chat", {
          description: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      pending = null;
    }
  }
</script>

{#if sourceId}
  <Button variant="ghost" size="lg" class="text-workspace-chrome aria-disabled:opacity-50"
    aria-label="Add to chat" aria-disabled={!src || pending !== null} aria-busy={pending !== null} onclick={attach}>
    <Paperclip />
    <span class="@max-[40rem]:hidden">{pending ? "Adding…" : "Add to chat"}</span>
  </Button>
{/if}
