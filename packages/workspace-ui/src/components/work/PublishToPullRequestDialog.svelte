<script lang="ts">
  import { untrack } from "svelte";
  import { Dialog } from "bits-ui";
  import { X } from "@lucide/svelte";
  import { PR_ARTIFACT_NAME_MAX_LENGTH, prArtifactNameError, prArtifactNameFrom } from "@solus/contracts/pr-artifacts";
  import { getSurfaceContext } from "../../contexts";
  import { sessionPullRequestsStore } from "../../contexts/prs/session-pull-requests.store.svelte";
  import { useScope } from "../../lib/keybindings/use-keybinding.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import { Input } from "../ui/input";
  import { workPullRequestTargets } from "./lib/work-pull-requests";

  let { open = $bindable(), workId, title }: { open: boolean; workId: string; title: string } = $props();

  const session = getSurfaceContext();
  const nameId = $props.id();

  const targets = $derived.by(() => {
    const work = session.worksStore.get(workId);
    const sessionIds = work?.sessionIds ?? (work?.sessionId ? [work.sessionId] : []);
    return workPullRequestTargets(sessionIds.flatMap((sessionId) => sessionPullRequestsStore.linksFor(sessionId)));
  });
  let chosenKey = $state<string | null>(null);
  const target = $derived(targets.find((candidate) => candidate.key === chosenKey) ?? (targets.length === 1 ? targets[0] : null));

  let name = $state(untrack(() => prArtifactNameFrom(title)));
  const nameError = $derived(prArtifactNameError(name));
  let isPublishing = $state(false);
  let failure = $state<string | null>(null);

  useScope("modal-dialog", { exclusive: true, pre: true, active: () => open });

  async function publish() {
    if (!target || nameError || isPublishing) return;
    isPublishing = true;
    failure = null;
    try {
      const { blockedResources } = await session.worksStore.publishToPullRequest(workId, target.pr, name.trim());
      toasts.success(`Published to #${target.number}`, {
        description: blockedResources.length
          ? `GitHub does not load ${blockedResources.length === 1 ? "1 network resource" : `${blockedResources.length} network resources`} that the page names.`
          : undefined,
      });
      open = false;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    } finally {
      isPublishing = false;
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-[10001] modal-backdrop duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none" />
    <Dialog.Content
      class="text-workspace-chrome fixed inset-0 z-[10001] m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100vw-2rem))] flex-col gap-5 overflow-y-auto rounded-2xl bg-(--solus-popover-bg) p-6 shadow-(--solus-popover-shadow) duration-150 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
      data-testid="publish-to-pull-request-dialog"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        requestInputFocus();
      }}
    >
      <Dialog.Close>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon-sm" class="absolute top-4 right-4 text-muted-foreground pointer-coarse:tap-area" aria-label="Close"><X size={16} /></Button>
        {/snippet}
      </Dialog.Close>
      <div class="flex flex-col gap-1 pr-8">
        <Dialog.Title class="font-medium text-foreground">Publish to pull request</Dialog.Title>
        <Dialog.Description class="text-pretty text-(--solus-text-secondary)">
          “{title}” goes to GitHub as an artifact of the pull request. Everyone who can read the pull request can read it.
        </Dialog.Description>
      </div>

      {#if targets.length === 0}
        <p class="text-pretty text-(--solus-text-secondary)" role="status">
          No pull request is linked to the sessions of this work. Link a pull request to the session first.
        </p>
      {:else}
        <form
          class="flex flex-col gap-5"
          onsubmit={(event) => {
            event.preventDefault();
            void publish();
          }}
        >
          <div class="flex flex-col gap-1.5" role="radiogroup" aria-label="Pull request">
            <span class="text-chrome-dense text-(--solus-text-tertiary)">Pull request</span>
            {#each targets as candidate (candidate.key)}
              {@const isChosen = candidate.key === target?.key}
              <button
                type="button"
                role="radio"
                aria-checked={isChosen}
                class="flex min-w-0 cursor-pointer items-baseline gap-2 overflow-hidden rounded-lg px-2.5 py-1.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[color-mix(in_srgb,var(--solus-accent)_50%,transparent)] pointer-coarse:py-2.5 {isChosen
                  ? 'bg-[var(--wash-2)] text-foreground'
                  : 'text-(--solus-text-secondary) hover:bg-[var(--wash-1)]'}"
                onclick={() => (chosenKey = candidate.key)}
              >
                <span class="shrink-0 font-mono tabular-nums">#{candidate.number}</span>
                <span class="min-w-0 flex-1 truncate">{candidate.title}</span>
                <span class="shrink-0 text-chrome-dense text-(--solus-text-tertiary)">{candidate.repository}</span>
              </button>
            {/each}
          </div>

          <div class="flex flex-col gap-1.5">
            <label for={nameId} class="text-chrome-dense text-(--solus-text-tertiary)">Name</label>
            <Input
              id={nameId}
              bind:value={name}
              type="text"
              autocomplete="off"
              maxlength={PR_ARTIFACT_NAME_MAX_LENGTH}
              aria-invalid={nameError ? "true" : undefined}
              aria-describedby="{nameId}-help"
            />
            <p id="{nameId}-help" class="text-pretty text-chrome-dense {nameError ? 'text-destructive' : 'text-(--solus-text-tertiary)'}">
              {nameError ?? "Reviewers see this name. To publish the same name again adds a version."}
            </p>
          </div>

          {#if failure}
            <p class="text-pretty text-destructive" role="alert">{failure}</p>
          {/if}

          <div class="flex justify-end gap-2">
            <Button type="button" variant="ghost" onclick={() => (open = false)}>Cancel</Button>
            <Button type="submit" disabled={!target || !!nameError || isPublishing} data-testid="publish-to-pull-request-submit">
              {isPublishing ? "Publishing…" : "Publish"}
            </Button>
          </div>
        </form>
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
