<script lang="ts">
  import type { BrowserRecordingRef } from "@solus/contracts/browser-types";
  import { Paperclip, Video as VideoIcon } from "@lucide/svelte";
  import type { HostMediaRequest } from "../../lib/host-media-url.svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { Button } from "../ui/button";
  import { browserCaptureAttachAction } from "./lib/capture-attachment";
  import { relativeTime } from "../../lib/relative-time";
  import TranscriptCard from "../conversation/TranscriptCard.svelte";
  import { HostVideoPlayer } from "../ui/video-player";
  import {
    recordingAspectRatio,
    recordingCaption,
    recordingStopNote,
    recordingTitle,
  } from "./lib/recording";

  /**
   * A recording an agent made of a browser page, as a player.
   *
   * Like a snapshot, the card is what the user sees whatever the agent writes
   * after it. The wire carries an asset id; the host signs a URL for the video
   * when the player needs it.
   */
  interface Props {
    recording: BrowserRecordingRef;
    /** The host that stored the recording. */
    serverId: string | undefined;
    tabId: string;
    skipMotion?: boolean;
  }

  let { recording, serverId, tabId, skipMotion = false }: Props = $props();

  const workspace = getWorkspaceContext();
  const action = $derived(browserCaptureAttachAction(workspace, serverId, recording, tabId));
  const title = $derived(recordingTitle(recording));
  const caption = $derived(recordingCaption(recording));
  const stopNote = $derived(recordingStopNote(recording));
  const aspectRatio = $derived(recordingAspectRatio(recording) ?? 16 / 9);
  const request = $derived<HostMediaRequest | null>(
    serverId
      ? {
          serverId,
          assetId: recording.assetId,
        }
      : null,
  );
</script>

<TranscriptCard
  title="Recording"
  target={caption}
  ariaLabel={`Recording of ${title}`}
  bodyLayout="player"
  data-testid="browser-recording-card"
  {skipMotion}
>
  {#snippet glyph()}<VideoIcon />{/snippet}
  {#snippet rail()}
    {#if action}
      <Button variant="ghost" size="sm" onclick={action.onAction}><Paperclip />Attach to chat</Button>
    {/if}
    <span>{relativeTime(recording.capturedAt)}</span>
  {/snippet}
  {#snippet body()}
    <!-- The video keeps its own shape, so a phone recording is not a strip
         in a wide black box. The width follows from a 22rem height cap. -->
    <div class="mx-auto" style:width={`min(100%, calc(22rem * ${aspectRatio}))`}>
      <HostVideoPlayer {request} label={title} {aspectRatio} />
    </div>
    <!-- A limit or a closed page ended it early: the video is shorter than
         the flow may have been, and the reader has to know why. -->
    {#if stopNote}
      <p class="px-1 pt-1.5 text-review-meta text-(--muted-foreground)">
        {stopNote}
      </p>
    {/if}
  {/snippet}
</TranscriptCard>
