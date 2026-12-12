<script module lang="ts">
  import type { Component } from "svelte";

  type RouteModule = { default: Component<any> };

  const loadedRouteModules = new Map<string, RouteModule>();

  function loadRoute(
    name: string,
    load: () => Promise<RouteModule>,
  ): RouteModule | Promise<RouteModule> {
    return (
      loadedRouteModules.get(name) ??
      load().then((module) => {
        loadedRouteModules.set(name, module);
        return module;
      })
    );
  }
</script>

<script lang="ts">
  import type { PaneEntry } from "../../contexts/workspace/routing/location";
  import { ROUTES, type RouteRef } from "../../contexts/workspace/routing/route-registry";
  import type { PaneSurfaceProps } from "./lib/pane-surface";
  import { getWorkspaceContext } from "../../contexts/workspace/workspace.context.svelte";
  import ConversationPaneSkeleton from "../conversation/ConversationPaneSkeleton.svelte";
  import SettingsPageSkeleton from "../settings/SettingsPageSkeleton.svelte";
  import PrReviewSkeleton from "../pr-review/PrReviewSkeleton.svelte";
  import TasksPageSkeleton from "../tasks/TasksPageSkeleton.svelte";
  import TaskPageSkeleton from "../tasks/task-page/TaskPageSkeleton.svelte";
  import AutomationsPageSkeleton from "../automations/AutomationsPageSkeleton.svelte";
  import AutomationBuilderSkeleton from "../automations/AutomationBuilderSkeleton.svelte";
  import InsightsPageSkeleton from "../insights/InsightsPageSkeleton.svelte";
  import ReviewLoadingSurface from "../review/ReviewLoadingSurface.svelte";
  import PlanModalSkeleton from "../plan/PlanModalSkeleton.svelte";
  import FilesRouteSkeleton from "../files/FilesRouteSkeleton.svelte";
  import BrowserSkeleton from "../browser/BrowserSkeleton.svelte";
  import SessionDraftPane from "../session-draft/SessionDraftPane.svelte";
  import ConversationPane from "../conversation/ConversationPane.svelte";
  import DocumentModalSkeleton from "../document-modal/DocumentModalSkeleton.svelte";
  import PrsPageSkeleton from "../prs/PrsPageSkeleton.svelte";
  import ListPageSkeleton from "./list-page/ListPageSkeleton.svelte";
  import RouteLoadError from "./RouteLoadError.svelte";
  import PaneChrome from "./PaneChrome.svelte";
  import { paneActions } from "./lib/pane-actions.svelte";
  import { setUnderStrip } from "./lib/pane-strip";
  import { setCopyTargetPane } from "./lib/pane-copy-target.svelte";

  interface Props extends Omit<PaneSurfaceProps, "paneId"> {
    pane: PaneEntry;
    surface: RouteRef;
  }

  let { pane, surface: ref, surfaceVisible = true, onAttachFile, onScreenshot }: Props = $props();

  const session = getWorkspaceContext();
  const actions = paneActions(() => pane.id);
  const descriptor = $derived(ROUTES[ref.name]);
  const isPage = $derived(descriptor.ownsTitlebarChrome === true);
  const isLeading = $derived(session.router.leadingPane.id === pane.id);
  setUnderStrip(() => !isLeading);
  setCopyTargetPane(() => pane.id);
  let routeLoadAttempt = $state(0);
</script>

{#snippet surface()}
  {#if ref.name === "draft"}
    <SessionDraftPane
      params={ref.params}
      paneId={pane.id}
      {surfaceVisible}
      {onAttachFile}
      {onScreenshot}
    />
  {:else if ref.name === "chat"}
    <ConversationPane
      params={ref.params}
      paneId={pane.id}
      {surfaceVisible}
      {onAttachFile}
      {onScreenshot}
    />
  {:else if ref.name === "work"}
    {#key routeLoadAttempt}
    {#await loadRoute("work", () => import("../work/WorkPane.svelte"))}
      <div class="relative h-full min-h-0 w-full">
        <DocumentModalSkeleton />
        <PaneChrome onClose={actions.close} closeLabel="Close loading work" />
      </div>
    {:then { default: WorkPane }}
      <WorkPane
        params={ref.params}
        paneId={pane.id}
        {onAttachFile}
        {onScreenshot}
      />
    {:catch error}
      <RouteLoadError {error} onRetry={() => (routeLoadAttempt += 1)} />
    {/await}
    {/key}
  {:else if descriptor.component}
    {#key `${ref.name}:${routeLoadAttempt}`}
    {#await loadRoute(ref.name, descriptor.component)}
      {#if ref.name === "settings"}
        <SettingsPageSkeleton />
      {:else if ref.name === "prReview"}
        <PrReviewSkeleton embedded={!isLeading} />
      {:else if ref.name === "tasks"}
        <TasksPageSkeleton />
      {:else if ref.name === "task"}
        <TaskPageSkeleton />
      {:else if ref.name === "automations"}
        <AutomationsPageSkeleton />
      {:else if ref.name === "automation"}
        <AutomationBuilderSkeleton />
      {:else if ref.name === "insights"}
        <InsightsPageSkeleton />
      {:else if ref.name === "prs"}
        <PrsPageSkeleton />
      {:else if ref.name === "folio"}
        <ListPageSkeleton page="folio" label="Loading workspace" hasPrimaryAction />
      {:else if ref.name === "notifications"}
        <ListPageSkeleton
          page="notifications"
          label="Loading notifications"
          hasViewSwitcher={false}
          toolbarFilters
          filterSlots={1}
          identWidth={120}
          plan={[[60, 40, 52, 34]]}
        />
      {:else if ref.name === "projects"}
        <ListPageSkeleton
          page="projects"
          label="Loading projects"
          hasViewSwitcher={false}
          hasPrimaryAction
          toolbarFilters
        />
      {:else if ref.name === "reviewMode"}
        <PrReviewSkeleton />
      {:else if ref.name === "plan"}
        <PlanModalSkeleton />
      {:else if ref.name === "review"}
        <div class="relative h-full min-h-0 w-full">
          <ReviewLoadingSurface view={ref.params.view ?? "diff"} />
          <PaneChrome
            onClose={actions.close}
            closeLabel="Close loading review"
          />
        </div>
      {:else if ref.name === "prDiff"}
        <div class="relative h-full min-h-0 w-full">
          <ReviewLoadingSurface view="diff" />
          <PaneChrome
            onClose={actions.close}
            closeLabel="Close loading diff"
          />
        </div>
      {:else if ref.name === "files"}
        <div class="relative h-full min-h-0 w-full">
          <FilesRouteSkeleton variant={ref.params.path ? "editor" : "tree"} />
          <PaneChrome
            onClose={actions.close}
            closeLabel="Close loading files"
          />
        </div>
      {:else if ref.name === "browser"}
        <div class="relative h-full min-h-0 w-full">
          <BrowserSkeleton label="browser" />
          <PaneChrome
            onClose={actions.close}
            closeLabel="Close loading browser"
          />
        </div>
      {:else if ref.name === "artifacts" || ref.name === "app"}
        <div class="h-full w-full" aria-busy="true"></div>
      {:else if ref.name === "subagent"}
        <div class="relative h-full min-h-0 w-full">
          <ConversationPaneSkeleton />
          {#if !isLeading}
            <PaneChrome
              onClose={actions.close}
              closeLabel="Close loading conversation"
            />
          {/if}
        </div>
      {:else}
        <div class="relative h-full min-h-0 w-full">
          <ConversationPaneSkeleton />
          {#if !isLeading}
            <PaneChrome
              onClose={actions.close}
              closeLabel="Close loading pane"
            />
          {/if}
        </div>
      {/if}
    {:then routeModule}
      {@const Surface = routeModule.default}
      <Surface
        params={ref.params}
        paneId={pane.id}
        {surfaceVisible}
        {onAttachFile}
        {onScreenshot}
      />
    {:catch error}
      <RouteLoadError {error} onRetry={() => (routeLoadAttempt += 1)} />
    {/await}
    {/key}
  {/if}
{/snippet}

{#if isPage}
  <div class="page-surface flex min-h-0 flex-col {isLeading ? 'flex-1' : 'h-full'}">
    {@render surface()}
  </div>
{:else}
  {@render surface()}
{/if}
