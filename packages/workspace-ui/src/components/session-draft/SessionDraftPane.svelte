<script lang="ts">
  import {
    codebasesStore,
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
  import { codebaseOf, projectHome, runHost } from "../../contexts/workspace/run-location";
  import AgentAuthCard from "../seats/AgentAuthCard.svelte";

  let {
    params,
    paneId,
    surfaceVisible = true,
    onAttachFile,
    onScreenshot,
  }: RouteSurfaceProps<"draft"> = $props();

  const session = getWorkspaceContext();
  // The new-tab home carries the colours of the sidebar's sky.
  const theme = getSettingsContext();
  const sky = useSkyScene(() => theme.skySceneChoice);

  // Send drops the draft the instant its session exists, but the bar is still
  // mid-send and goes on to clear the text it just dispatched. Its prompt is
  // the session's object by then, so those last writes land where they should —
  // holding the draft here only keeps it reachable until this surface unmounts.
  let sent = $state<SessionDraft | null>(null);
  const draft = $derived(session.drafts.sessionDrafts.get(params.draftId) ?? sent);
  // Beside another pane the composer needs the same seam a split chat draws;
  // in the leading pane it is the leftmost surface and draws none.
  const isAside = $derived(paneId !== session.router.leadingPane.id);
  // Full-page draft only: the split composer has its own chrome.
  const showsMark = $derived(!isAside && theme.showsDraftMark);
  // A draft that is gone — dropped empty while its tab was put away with
  // another page's strip — has nothing to show, so its tab closes rather than
  // standing empty. The leading pane falls back to its home.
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

  // A draft no host can run has no composer: the pane asks for a host instead
  // (docs/plans/draft-connect-host.md). The clock runs only while no host is
  // ready, to keep "last seen" current.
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
  // The last answer, so a Retry from the connect page keeps the page while it dials.
  let lastHostGate: DraftHostGate = "compose";
  const hostGate = $derived((lastHostGate = draftHostGate(gatedHosts, lastHostGate)));

  // A draft is its own routed surface, so it owns the focus transition into its
  // own composer. Address the mounted InputBar directly rather than broadcasting
  // a workspace focus request. The picker is the one valid temporary owner;
  // once it closes, the draft takes the caret.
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
  // A draft in a codebase this client knows names the codebase, as its sidebar row and the picker do.
  const codebaseId = $derived(codebaseOf(draft?.run));
  const codebaseName = $derived(codebaseId ? codebasesStore.codebaseOf(codebaseId)?.name : undefined);
  const projectName = $derived(codebaseName ?? projectDirLabel(projectRoot));
  // A chat has no project to build in; "build in ~?" names nothing either. Both
  // drop the object, and only the chip below is left to do the choosing.
  const inChat = $derived(isChat(projectRoot));
  const hasProject = $derived(!inChat && projectName !== "~");
  // Only a headline click sets an external anchor. Closing clears it so the
  // next open from the input header uses the chip's own trigger.
  let projectPickerOpen = $state(false);
  let projectPickerAnchor = $state<HTMLButtonElement | null>(null);

  /**
   * Send is the moment a draft stops being one: the session is created, its tab
   * mounts, and this pane hands the pane back to the conversation pool. The
   * prompt object is carried into the new tab by `createSession`, so the text
   * the bar is about to clear is the same object the send reads.
   */
  function dispatch(text: string): boolean {
    if (!draft) return false;
    sent = draft;
    // Beside the leading pane the new session stays pinned here, so this pane
    // must name it and the pool must not take it: an unnamed chat route is the
    // pool's, which renders the active tab — the same conversation twice, and a
    // pane with no session of its own for its close button to let go of.
    // A lead is written with its task page beside it, and the draft's strip
    // goes with the session it starts.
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

  /**
   * ⌘Enter. The session starts where nothing can see it start — no activation,
   * no caret moved — and this pane takes a fresh draft aimed at the same
   * project, model and task, so the next prompt can be typed straight away.
   */
  function dispatchInBackground(text: string): boolean {
    if (!draft) return false;
    sent = draft;
    return session.drafts.startDraftInBackground(draft.id, text, isAside ? "companion" : "leading");
  }

  /** Nothing has started, so there is no tab to close — the draft is dropped and
   *  the pane it was filling goes with it. */
  function discard() {
    session.drafts.discardSessionDraft(params.draftId);
    requestInputFocus();
  }
</script>

{#snippet headline()}
  <!-- The headline is display type, not chrome, so it has no responsive rung.
       The question shares the bar's measure, so it is never wider than the
       composer under it on any display. -->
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
          {codebaseId}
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
  <!-- One question, then the composer. Everything a new session needs — project,
       task, model — sits on the bar directly below, so this stays a headline. -->
  <div class="relative flex h-full min-h-0 w-full flex-col items-center justify-center gap-5 px-6 py-3">
    {#if showsMark}
      <DraftMark scene={sky.current} />
    {/if}
    <!-- The composer is what sits centred, at every width; the question rests
         on top of it rather than pushing it down, so the bar does not move as
         the headline wraps. The full-page new tab home is narrower than the
         conversation, so the empty page reads as one focused prompt — until
         60% would cramp the bar, when it takes up to 30rem of the pane. -->
    <!-- `draft-clearing` keeps the mark off the headline, the card, and the
         menus under it: the pane's own background, soft at the edges, behind
         each. It is the composer's own box, so it follows the card as it
         grows and the headline as it wraps. `isolate` holds both under the
         composer and over the mark. -->
    <div
      class={cn(
        "relative w-full",
        showsMark && "isolate",
        isAside ? "max-w-(--solus-reading-max)" : "max-w-[max(min(60%,50rem),min(100%,30rem))]",
      )}
      class:draft-clearing={showsMark}
    >
      <div class="absolute inset-x-0 bottom-full pb-4" class:draft-clearing={showsMark}>{@render headline()}</div>
      <!-- A sign-in this draft asked for with /design-login or /mcp login. It
           stands above the composer, where the conversation shows it too. Its
           session takes the draft's id, so the card moves into the conversation on Send. -->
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

    <!-- What cloud onboarding asked and was skipped. Cloud only; renders nothing
         when setup is complete. -->
    {#if !isAside}
      <GetStartedList class="max-w-[max(min(60%,50rem),min(100%,30rem))]" />
    {/if}
  </div>
{/snippet}

{#snippet surface(current: SessionDraft)}
  {#if hostGate === "connect"}
    <!-- Only a draft whose host is not connected shows this page. -->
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
    <!-- Beside another pane the draft is a surface among surfaces, so it carries
         the same header a split chat does — where it will run, its rail, and the
         way out. In the leading pane that chrome is the workspace's own. -->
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
  /* The pane's own background (the conversation card's), opaque over the
     composer with 1.5rem to spare above and below and 2rem at the sides, then
     fading out. Under the composer's content and over the mark, by the
     `isolate` above. */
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
