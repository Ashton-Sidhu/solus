<script lang="ts">
  import {
    projectsStore,
    getSettingsContext,
    getWorkspaceContext,
    runtime,
    serversStore,
    groupKeyFor,
    hosts,
    agentAuthStore,
  } from "../../contexts";
  import { projectDirLabel } from "../../lib/paths";
  import { isChat } from "@solus/contracts/chat";
  import { cn } from "../../lib/utils";
  import { requestInputFocus } from "../../lib/inputFocus";
  import type { SessionDraft } from "../../contexts/workspace/session-draft.svelte";
  import type { RouteSurfaceProps } from "../ui/lib/pane-surface";
  import AsidePaneShell from "../layout/AsidePaneShell.svelte";
  import DraftComposer from "./DraftComposer.svelte";
  import DraftMark from "./DraftMark.svelte";
  import { draftHostGate, type DraftHostGate, type GatedHost } from "./lib/host-gate";
  import { liveActivityClock } from "../../lib/shared-clock";
  import { useSkyScene } from "../../lib/sky-scene.svelte";
  import GetStartedList from "../onboarding/GetStartedList.svelte";
  import ProjectFavicon from "../ui/ProjectFavicon.svelte";
  import { projectIdOf, projectHome, runHost } from "../../contexts/workspace/run-location";
  import AgentAuthCard from "../seats/AgentAuthCard.svelte";

  let {
    params,
    paneId,
    surfaceVisible = true,
    onAttachFile,
    onScreenshot,
  }: RouteSurfaceProps<"draft"> = $props();

  const session = getWorkspaceContext();
  const theme = getSettingsContext();
  const sky = useSkyScene(() => theme.skySceneChoice);

  let sent = $state<SessionDraft | null>(null);
  const draft = $derived(session.drafts.sessionDrafts.get(params.draftId) ?? sent);
  const isAside = $derived(paneId !== session.router.leadingPane.id);
  const showsMark = $derived(!isAside && theme.showsDraftMark);
  $effect(() => {
    if (draft || !session.router.pane(paneId)) return;
    const draftId = params.draftId;
    if (isAside) {
      session.router.closeSurfacesWhere((ref) => ref.name === "draft" && ref.params.draftId === draftId);
    } else {
      session.router.closePane(paneId);
    }
  });
  let composerInput = $state<ReturnType<typeof DraftComposer> | null>(null);

  const gatedHosts = $derived<GatedHost[]>(
    serversStore.executionServers.map((server) => ({
      ...server,
      state: serversStore.readinessFor(server.id),
      isPreparing: hosts.get(server.id).me.isPreparing,
    })),
  );
  const hasReadyHost = $derived(gatedHosts.some((host) => host.readiness === "ready"));
  let now = $state(Date.now());
  $effect(() => {
    if (hasReadyHost) return;
    return liveActivityClock.subscribe((value) => (now = value));
  });
  let lastHostGate: DraftHostGate = "compose";
  const hostGate = $derived((lastHostGate = draftHostGate(gatedHosts, lastHostGate)));

  $effect(() => {
    const draftId = params.draftId;
    if (
      !surfaceVisible ||
      !draft ||
      session.ui.unifiedPickerOpen ||
      runtime.shouldSuppressFocus
    )
      return;
    const focusFrame = requestAnimationFrame(() => {
      if (
        surfaceVisible &&
        !session.ui.unifiedPickerOpen &&
        params.draftId === draftId &&
        session.drafts.sessionDrafts.has(draftId)
      ) {
        composerInput?.focus();
      }
    });
    return () => cancelAnimationFrame(focusFrame);
  });

  const project = $derived(draft ? projectHome(draft.run) : undefined);
  const projectRoot = $derived(project?.path ?? "~");
  const projectId = $derived(projectIdOf(draft?.run));
  const savedName = $derived(projectId ? projectsStore.projectOf(projectId)?.name : undefined);
  const projectName = $derived(savedName ?? projectDirLabel(projectRoot));
  const inChat = $derived(isChat(projectRoot));
  const hasProject = $derived(!inChat && projectName !== "~");
  let projectPickerOpen = $state(false);
  let projectPickerAnchor = $state<HTMLButtonElement | null>(null);

  function dispatch(text: string): boolean {
    if (!draft) return false;
    sent = draft;
    const tabId = session.drafts.startSessionDraft(params.draftId, {
      via: "click",
      activate: !isAside,
    });
    if (!tabId) return false;
    const started = isAside ? session.sessionFor(tabId) : null;
    session.router.navigate(
      { name: "chat", params: started ? { sessionId: started.id } : {} },
      { target: isAside ? "companion" : "leading", inPlace: true },
    );
    if (isAside) requestInputFocus({ tabId });
    return session.dispatch.sendMessage(text, undefined, tabId);
  }

  function dispatchInBackground(text: string): boolean {
    if (!draft) return false;
    sent = draft;
    return session.drafts.startDraftInBackground(draft.id, text, isAside ? "companion" : "leading");
  }

  function discard() {
    session.drafts.discardSessionDraft(params.draftId);
    requestInputFocus();
  }
</script>

{#snippet headline()}
  <h1
    class="w-full text-center text-3xl leading-[1.25] font-normal tracking-tight text-pretty text-(--solus-text-primary)"
  >
    {#if hasProject}
      What should we build in
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={projectPickerOpen}
        aria-label="Change project — currently {projectName}"
        onclick={(event) => {
          projectPickerAnchor = event.currentTarget;
          projectPickerOpen = true;
        }}
        title={projectName}
        class="group inline-flex max-w-64 items-baseline align-baseline whitespace-nowrap focus-visible:outline-none"
        ><ProjectFavicon
          projectKey={groupKeyFor(project?.serverId ?? "", projectRoot)}
          {projectId}
          class="mr-[0.28em] ml-[0.05em] size-[1cap] translate-y-[0.08em] self-center"
        /><span
          class="min-w-0 overflow-x-clip text-ellipsis underline decoration-dotted decoration-[color:var(--solus-text-tertiary)] underline-offset-[0.16em] transition-[text-decoration-color] duration-[var(--duration-quick)] ease-(--ease-premium) group-hover:decoration-[color:var(--solus-text-secondary)] group-focus-visible:decoration-[color:var(--solus-accent)]"
          >{projectName}</span
        ></button
      >?
    {:else if inChat}
      What can I help with?
    {:else}
      What should we build?
    {/if}
  </h1>
{/snippet}

{#snippet composer(current: SessionDraft)}
  <div class="relative flex h-full min-h-0 w-full flex-col items-center justify-center gap-5 px-6 py-3">
    {#if showsMark}
      <DraftMark scene={sky.current} />
    {/if}

    <div
      data-draft-composer
      class={cn(
        "relative w-full",
        showsMark && "isolate",
        isAside ? "max-w-(--solus-reading-max)" : "max-w-[max(min(60%,50rem),min(100%,44rem))]",
      )}
      class:draft-clearing={showsMark}
    >
      <div class="absolute inset-x-0 bottom-full pb-4" class:draft-clearing={showsMark}>{@render headline()}</div>
      {#if agentAuthStore.visibleFor(runHost(current.run), current.id)}
        <div class="mb-3"><AgentAuthCard /></div>
      {/if}
      <DraftComposer
        bind:this={composerInput}
        draft={current}
        {paneId}
        active={surfaceVisible}
        isPrimary={!isAside}
        spacious
        maxHeight={260}
        {projectPickerAnchor}
        bind:projectPickerOpen={
          () => projectPickerOpen,
          (open) => {
            projectPickerOpen = open;
            if (!open) projectPickerAnchor = null;
          }
        }
        onDispatch={dispatch}
        onDispatchInBackground={dispatchInBackground}
        {onAttachFile}
        {onScreenshot}
      />
    </div>

    {#if !isAside}
      <GetStartedList run={current.run} sourceId={current.id} class="relative max-w-[max(min(60%,50rem),min(100%,44rem))]" />
    {/if}
  </div>
{/snippet}

{#snippet surface(current: SessionDraft)}
  {#if hostGate === "connect"}
    {#await import("./ConnectHostPage.svelte") then { default: ConnectHostPage }}
      <ConnectHostPage
        hosts={gatedHosts}
        draftText={current.prompt.text.trim()}
        {surfaceVisible}
        compact={isAside}
        {now}
      />
    {/await}
  {:else}
    {@render composer(current)}
  {/if}
{/snippet}

{#if draft}
  {#if isAside}
    <AsidePaneShell
      {paneId}
      {draft}
      centered
      onClose={discard}
      closeLabel="Discard draft"
    >
      {#snippet body()}{@render surface(draft)}{/snippet}
    </AsidePaneShell>
  {:else}
    {@render surface(draft)}
  {/if}
{/if}

<style>
  .draft-clearing::before {
    content: "";
    position: absolute;
    inset: -4rem -5rem;
    z-index: -1;
    pointer-events: none;
    background: var(--solus-container-bg);
    mask-image:
      linear-gradient(to right, transparent, black 3rem, black calc(100% - 3rem), transparent),
      linear-gradient(to bottom, transparent, black 2.5rem, black calc(100% - 2.5rem), transparent);
    mask-composite: intersect;
  }
</style>
