<script lang="ts">
  import { LoaderCircle as RunningIcon } from "@lucide/svelte";
  import type { NotificationAction } from "@solus/client-core/notifications/subjects/subject-module";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { Button } from "../ui/button";
  import { Textarea } from "../ui/textarea";

  interface Props {
    actions: NotificationAction[];
    runningId: string | null;
    composingId: string | null;
    failure: string | null;
    canRun: boolean;
    disabledReason: string;
    onStart: (action: NotificationAction) => void;
    onSend: (action: NotificationAction, text: string) => void;
    onCancel: () => void;
  }
  let { actions, runningId, composingId, failure, canRun, disabledReason, onStart, onSend, onCancel }: Props = $props();

  let text = $state("");
  const composing = $derived(actions.find((action) => action.id === composingId && action.input) ?? null);
  const canSend = $derived(canRun && (composing?.input === "optional-text" || text.trim() !== ""));

  function send() {
    if (composing && canSend) onSend(composing, text.trim());
  }

  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  }
</script>

<section class="flex flex-col gap-3" aria-label="Actions">
  {#if actions.length > 0}
    <div class="flex flex-wrap items-center gap-2">
      {#each actions as action (action.id)}
        <Button
          variant={action.primary ? "default" : "outline"}
          size="sm"
          class="max-w-full min-w-0 overflow-hidden pointer-coarse:min-h-11"
          disabled={!canRun}
          aria-expanded={action.input ? composing?.id === action.id : undefined}
          title={canRun ? (action.primary ? `${action.label} (${comboHint("notifications.primary-action")})` : action.label) : disabledReason}
          onclick={() => onStart(action)}
        >
          {#if runningId === action.id}<RunningIcon class="animate-spin" aria-hidden="true" />{/if}
          <span class="truncate">{action.label}</span>
        </Button>
      {/each}
    </div>
  {/if}
  {#if composing}
    {#key composing.id}
      <form class="flex flex-col gap-2" onsubmit={(event) => { event.preventDefault(); send(); }}>
        <Textarea
          autofocus
          bind:value={text}
          readonly={runningId !== null}
          aria-label="{composing.label}: text"
          placeholder={composing.input === "optional-text" ? "Add a reason (optional)…" : "Write a message…"}
          submitOn="mod-enter"
          onSubmit={send}
          onkeydown={cancelOnEscape}
        />
        <div class="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onclick={onCancel}>Cancel</Button>
          <Button type="submit" size="sm" disabled={!canSend}>
            {#if runningId === composing.id}<RunningIcon class="animate-spin" aria-hidden="true" />{/if}Send
          </Button>
        </div>
      </form>
    {/key}
  {/if}
  {#if failure}<p class="m-0 text-chrome-dense break-words text-destructive" role="alert">{failure}</p>{/if}
</section>
