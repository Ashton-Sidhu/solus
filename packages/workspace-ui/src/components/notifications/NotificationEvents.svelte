<script lang="ts">
  import { Bell as BellIcon } from "@lucide/svelte";
  import { asksForPerson } from "@solus/contracts/notifications";
  import type { HubEvents } from "@solus/client-core/notifications/hub-client";
  import { notificationActor } from "@solus/client-core/notifications/presentation";
  import { notificationHeadline } from "@solus/client-core/notifications/subjects/index";
  import { relativeTime } from "../../lib/relative-time";
  import { Button } from "../ui/button";
  import { TimelineStep } from "../ui/timeline";
  import UserAvatar from "../users/UserAvatar.svelte";

  interface Props {
    history: HubEvents | undefined;
    eventCount: number;
    now: number;
    onRetry: () => void;
  }
  let { history, eventCount, now, onRetry }: Props = $props();

  const events = $derived(history?.events ?? []);
</script>

<section class="text-chrome-dense" aria-label="Events">
  <h2 class="mb-4 text-xs font-medium text-muted-foreground uppercase">Events</h2>
  {#if history?.status === "failed"}
    <div class="mb-3 flex items-center gap-3" role="alert">
      <span class="min-w-0 flex-1 text-destructive">Solus could not read the events from this source.</span>
      <Button variant="outline" size="sm" onclick={onRetry}>Try again</Button>
    </div>
  {:else if events.length === 0}
    <p class="m-0 text-muted-foreground" role="status">{history?.status === "ready" ? "This notification has no events." : "Loading the events…"}</p>
  {/if}
  {#if events.length > 0}
    <ol class="relative flex flex-col gap-5" role="list">
      <span class="absolute top-2 bottom-2 left-[11px] w-px bg-border" aria-hidden="true"></span>
      {#each events as event (event.id)}
        {@const actor = notificationActor(event)}
        {@const user = event.by.kind === "user" ? event.by.user : null}
        <TimelineStep layout="activity" tone={user ? "avatar" : undefined}>
          {#snippet glyph()}
            {#if user}<UserAvatar {user} size={20} />{:else}<BellIcon size={12} />{/if}
          {/snippet}
          <div class="min-w-0 flex-1 pt-1">
            <p class="m-0 text-muted-foreground">
              <span class="font-medium text-foreground">{notificationHeadline(event)}</span>
              {#if actor}<span>· {actor}</span>{/if}
              <span title={new Date(event.createdAt).toLocaleString()}>· {relativeTime(event.createdAt, now)}</span>
              {#if asksForPerson(event.facts)}
                <span>· {event.resolvedAt === null ? "Needs you" : "Resolved"}</span>
              {/if}
            </p>
            {#if event.text}<p class="m-0 mt-1 break-words whitespace-pre-line text-foreground">{event.text}</p>{/if}
          </div>
        </TimelineStep>
      {/each}
    </ol>
    {#if events.length < eventCount}
      <p class="m-0 mt-4 text-muted-foreground">These are the newest {events.length} of {eventCount} events.</p>
    {/if}
  {/if}
</section>
