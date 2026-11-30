<script lang="ts">
  /** Continue on another host (docs/plans/continue-on-another-host.md §6): the
   *  hosts the session's source host reaches, each one that cannot take the
   *  session disabled with its reason. Arrow keys move, Enter continues, and
   *  Escape closes. Focus goes back to the composer. */
  import { getWorkspaceContext } from "../../contexts";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { isSessionBusyStatus } from "@solus/contracts/types";
  import { Button } from "../ui/button";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";
  import { nextOpenTarget } from "./lib/continue-on-host";

  interface Props {
    tabId: string;
  }
  let { tabId }: Props = $props();

  const session = getWorkspaceContext();
  const sess = $derived(session.sessionFor(tabId));
  const loaded = $derived(session.continuations.targetsFor(tabId));
  const targets = $derived(loaded.state === "ready" ? loaded.targets : []);
  const isTurnRunning = $derived(!!sess && (isSessionBusyStatus(sess.status) || sess.status === "background"));
  let picked = $state<number | null>(null);
  // Until the person moves, the first host that can take the session is chosen.
  const selected = $derived(picked ?? nextOpenTarget(targets, -1, 1));
  let isSending = $state(false);
  let listEl: HTMLDivElement | null = $state(null);

  /** The dialog takes focus as it opens, so the arrow keys and Enter act at once. */
  function focusOnOpen(element: HTMLElement): void {
    element.focus();
  }

  function close(): void {
    session.continuations.closeDialog();
    requestInputFocus({ tabId });
  }

  async function continueOn(index: number): Promise<void> {
    const target = targets[index];
    if (!target || target.reason !== null || isSending) return;
    isSending = true;
    const continued = await session.continuations.continueOn(tabId, target.hostId);
    isSending = false;
    if (continued) close();
  }

  function move(delta: 1 | -1): void {
    picked = nextOpenTarget(targets, selected, delta);
    listEl?.querySelector<HTMLElement>(`[data-index="${picked}"]`)?.focus();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && !event.isComposing) {
      // Cancel and Continue answer Enter themselves.
      if (event.target instanceof HTMLElement && event.target.closest("button:not([role=option])")) return;
      event.preventDefault();
      void continueOn(selected);
    }
  }

  // A modal: shortcuts behind it stay quiet while it is open.
  useScope("modal-dialog", { exclusive: true, pre: true });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  data-solus-ui
  class="modal-backdrop pointer-events-auto fixed inset-0 z-[10008] flex items-start justify-center pt-[18vh]"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) close();
  }}
  onkeydown={onKeydown}
>
  <div
    class="flex outline-none w-[clamp(18rem,38vw,28rem)] max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-2xl border-[0.0625rem] border-(--solus-popover-border) bg-(--solus-popover-bg) p-[1.125rem] text-workspace-chrome shadow-[var(--solus-popover-shadow)]"
    role="dialog"
    aria-label="Continue on another host"
    aria-modal="true"
    tabindex="-1"
    {@attach focusOnOpen}
  >
    <div class="flex flex-col gap-1">
      <span class="font-medium">Continue on another host</span>
      <span class="text-chrome-dense text-pretty text-(--solus-text-tertiary)">
        {isTurnRunning
          ? "The session continues there when this turn ends. The code and the conversation go with it."
          : "The next turn runs there. The code and the conversation go with it."}
      </span>
    </div>

    {#if loaded.state === "loading"}
      <p role="status" class="m-0 text-chrome-dense text-(--solus-text-tertiary)">Finding hosts…</p>
    {:else if loaded.state === "failed"}
      <div role="alert" class="flex items-center justify-between gap-2 text-chrome-dense text-(--solus-text-secondary)">
        <span class="min-w-0 truncate">Could not list the hosts: {loaded.message}</span>
        <Button variant="ghost" size="sm" onclick={() => void session.continuations.loadTargets(tabId)}>Try again</Button>
      </div>
    {:else if targets.length === 0}
      <p class="m-0 text-chrome-dense text-pretty text-(--solus-text-tertiary)">
        No other host can take this session. Add a machine in Settings, then try again.
      </p>
    {:else}
      <div bind:this={listEl} class="-mx-1.5 flex flex-col gap-0.5" role="listbox" aria-label="Hosts">
        {#each targets as target, index (target.hostId)}
          <button
            type="button"
            role="option"
            data-index={index}
            aria-selected={index === selected}
            aria-disabled={target.reason !== null}
            disabled={target.reason !== null || isSending}
            tabindex={index === selected ? 0 : -1}
            class="flex min-w-0 items-center gap-2.5 overflow-hidden rounded-lg px-1.5 py-1.5 text-left outline-none hover:bg-(--solus-surface-hover) focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:cursor-not-allowed aria-selected:bg-(--solus-surface-hover)"
            onfocus={() => (picked = index)}
            onclick={() => void continueOn(index)}
          >
            <HostOperatingSystemIcon os={target.os ?? undefined} size={16} class="shrink-0 text-(--solus-text-secondary)" />
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate {target.reason ? 'text-(--solus-text-tertiary)' : 'text-(--solus-text-primary)'}">{target.label}</span>
              {#if target.reason}
                <span class="truncate text-chrome-dense text-(--solus-text-tertiary)">{target.reason}</span>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    {/if}

    <div class="flex justify-end gap-2">
      <Button variant="ghost" size="sm" onclick={close}>Cancel</Button>
      <Button
        size="sm"
        disabled={isSending || targets[selected]?.reason !== null}
        onclick={() => void continueOn(selected)}
      >{isSending ? "Continuing…" : "Continue"}</Button>
    </div>
  </div>
</div>
