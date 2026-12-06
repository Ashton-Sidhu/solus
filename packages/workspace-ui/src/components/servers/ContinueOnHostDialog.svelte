<script lang="ts">
  import { Dialog, RadioGroup } from "bits-ui";
  import { LoaderCircle, RotateCw as RetryIcon } from "@lucide/svelte";
  import { getWorkspaceContext } from "../../contexts";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { Button } from "../ui/button";
  import HostOperatingSystemIcon from "./HostOperatingSystemIcon.svelte";
  import { chosenContinueTarget, continueHostChoices } from "./lib/continue-on-host-picker";

  interface Props {
    tabId: string;
    open: boolean;
    onClose: () => void;
  }
  let { tabId, open, onClose }: Props = $props();

  const workspace = getWorkspaceContext();
  const choices = $derived(continueHostChoices(workspace.continuations.targetsFor(tabId)));
  const targets = $derived(choices.state === "ready" ? choices.targets : []);
  let picked = $state<string | null>(null);
  const chosen = $derived(chosenContinueTarget(targets, picked));

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => open });

  function continueThere(): void {
    if (!chosen) return;
    const hostId = chosen.hostId;
    onClose();
    void workspace.continuations.continueOn(tabId, hostId);
  }
</script>

<Dialog.Root {open} onOpenChange={(next) => { if (!next) onClose(); }}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-50 modal-backdrop" />
    <Dialog.Content
      class="text-workspace-chrome fixed top-1/2 left-1/2 z-50 flex w-[min(30rem,calc(100vw-2rem))] -translate-1/2 flex-col gap-3 rounded-[14px] bg-(--popover) p-4 shadow-[shadow:0_0_0_0.5px_var(--hairline-strongest),0_0.5rem_1rem_-0.5rem_rgba(0,0,0,0.18),0_2rem_3rem_-1.5rem_rgba(0,0,0,0.34)]"
      data-testid="continue-on-host-dialog"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        requestInputFocus({ tabId });
      }}
    >
      <div class="flex min-w-0 flex-col gap-1">
        <Dialog.Title class="font-medium text-(--solus-text-primary)">Continue on another host</Dialog.Title>
        <Dialog.Description class="text-pretty text-(--solus-text-secondary)">
          The session takes its conversation and its code there, uncommitted changes included. Its next turn runs on that host.
        </Dialog.Description>
      </div>
      {#if choices.state === "loading"}
        <p role="status" class="m-0 flex items-center gap-2 text-(--solus-text-tertiary)">
          <LoaderCircle size={14} class="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Loading hosts…
        </p>
      {:else if choices.state === "failed"}
        <div class="flex min-w-0 items-center gap-2">
          <p role="alert" class="m-0 min-w-0 flex-1 text-pretty text-(--destructive)">{choices.message}</p>
          <Button size="sm" variant="ghost" onclick={() => void workspace.continuations.loadTargets(tabId)}>
            <RetryIcon size={14} aria-hidden="true" />Retry
          </Button>
        </div>
      {:else if targets.length === 0}
        <p class="m-0 text-(--solus-text-tertiary)">No other host can take this session.</p>
      {:else}
        <RadioGroup.Root
          aria-label="Host to continue on"
          class="flex min-w-0 flex-col gap-0.5"
          value={chosen?.hostId ?? ""}
          onValueChange={(next) => (picked = next)}
        >
          {#each targets as target (target.hostId)}
            <RadioGroup.Item
              value={target.hostId}
              disabled={target.reason !== null}
              class="group flex min-w-0 items-start gap-2.5 overflow-hidden rounded-lg px-2 py-1.5 text-left outline-none hover:bg-(--solus-surface-hover) focus-visible:ring-2 focus-visible:ring-(--solus-accent) disabled:cursor-not-allowed disabled:hover:bg-transparent"
            >
              <span class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-(--hairline-strong) group-data-[state=checked]:border-(--solus-accent) group-data-disabled:opacity-50">
                <span class="size-2 rounded-full bg-(--solus-accent) opacity-0 group-data-[state=checked]:opacity-100"></span>
              </span>
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="flex min-w-0 items-center gap-1.5 font-medium group-data-disabled:text-(--solus-text-tertiary)">
                  <HostOperatingSystemIcon os={target.os ?? undefined} size={14} class="shrink-0" />
                  <span class="min-w-0 truncate">{target.label}</span>
                </span>
                {#if target.reason}
                  <span class="text-chrome-dense text-(--solus-text-tertiary)">{target.reason}</span>
                {/if}
              </span>
            </RadioGroup.Item>
          {/each}
        </RadioGroup.Root>
        {#if choices.stayingNote}
          <p class="m-0 text-chrome-dense text-pretty text-(--solus-text-tertiary)" data-testid="continue-staying-note">{choices.stayingNote}</p>
        {/if}
      {/if}
      <div class="flex items-center justify-end gap-1.5 pt-0.5">
        <Button size="sm" variant="ghost" onclick={onClose}>Cancel</Button>
        <Button size="sm" disabled={!chosen} onclick={continueThere}>
          {chosen ? `Continue on ${chosen.label}` : "Continue"}
        </Button>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
