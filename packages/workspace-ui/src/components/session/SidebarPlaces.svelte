<script lang="ts">
  import { untrack } from "svelte";
  import {
    LibraryBig as BooksIcon,
    Globe as BrowserIcon,
    Search as SearchIcon,
    Workflow as WorkflowIcon,
    FolderGit2 as ProjectsIcon,
    Activity as ActivityIcon,
    MessagesSquare as SessionsIcon,
  } from "@lucide/svelte";
  import { projectScopeOf } from "@solus/contracts/types";
  import { getPullRequestsContext, getSettingsContext, getWorkspaceContext, hosts, serversStore } from "../../contexts";
  import { appsStore, type AppRow } from "../../contexts/apps/apps.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import {
    SIDEBAR_PLACES,
    appMenuTarget,
    dropLineY,
    dropTargetAt,
    insertionIndex,
    appPinOf,
    isSamePin,
    pinnedRows,
    placeMenuTarget,
    shownPlaces,
    withAppMoved,
    withPlaceMoved,
    type SidebarAppPin,
    type SidebarPlaceId,
    type SidebarPlacesMenuTarget,
  } from "../../lib/sidebar-places";
  import { appMonogram, appTileHue } from "@solus/client-core/app-tile";
  import AppTile from "../app/AppTile.svelte";
  import { appIconsStore } from "../../contexts/apps/app-icons.store.svelte";
  import { frameChrome } from "../layout/frame-chrome.store.svelte";
  import { comboHint } from "../../lib/keybindings/manifest";
  import { pointAnchor, type PanelMenuAnchor } from "../project-panel/lib/panel-items";
  import { Button } from "../ui/button";
  import { GitPullRequestIcon, IssueOpenedIcon } from "../ui/octicons";
  import * as TooltipUI from "../ui/tooltip";
  import SidebarAccountFooter from "./SidebarAccountFooter.svelte";
  import SidebarPlacesMenu from "./SidebarPlacesMenu.svelte";

  interface PlaceButton {
    label: string;
    shortcut?: string;
    isActive: boolean;
    onclick: () => void;
    icon?: typeof BooksIcon;
    monogram?: string;
    monogramHue?: number;
    iconUrl?: string | null;
    reviewCount?: number;
    reviewLabel?: string;
    countTestId?: string;
  }

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  const isGuest = $derived(hosts.runOn?.me.isGuest ?? false);
  const pullRequests = getPullRequestsContext();
  const needsReviewServerId = $derived(session.serverIdForContextOrNull(session.ctx));
  const needsReviewCount = $derived(
    needsReviewServerId ? pullRequests.needsReview.countFor(needsReviewServerId, session.ctx) : 0,
  );
  const needsReviewScope = $derived(projectScopeOf(session.ctx.session));
  $effect(() => {
    void needsReviewServerId;
    void needsReviewScope;
    return untrack(() => pullRequests.needsReview.wantShown(session));
  });
  const reviewInboxCount = $derived(session.worksStore.reviews.inbox.length);

  const places = $derived(
    isGuest
      ? SIDEBAR_PLACES.filter((place) => place.id === "search")
      : shownPlaces(settings.sidebarPlaces, settings.sidebarPlacesHiddenOnDevice),
  );
  const pinOfRow = (row: AppRow) => appPinOf(row.serverId, row.app.id, serversStore.hostFor(row.serverId));
  const pinnedApps = $derived(isGuest ? [] : pinnedRows(settings.sidebarApps, appsStore.rows, pinOfRow));
  const hasPins = $derived(!isGuest && settings.sidebarApps.length > 0);
  $effect(() => {
    if (hasPins) return appsStore.watch();
  });

  const showsSession = $derived(
    session.router.destination.name === "chat" || session.router.destination.name === "draft",
  );
  const atSessions = $derived(showsSession && !session.router.at("settings"));

  function showSessions() {
    if (session.router.at("settings")) session.router.close("settings");
    if (!showsSession) session.router.close(session.router.destination.name);
    else if (!frameChrome.sidebarOpen) frameChrome.toggleSidebar?.();
    requestInputFocus();
  }

  function togglePrs() {
    session.togglePrs();
    requestInputFocus();
  }

  function placeButton(id: SidebarPlaceId): PlaceButton {
    switch (id) {
      case "workspace":
        return {
          label: "Workspace",
          shortcut: comboHint("global.toggle-workspace"),
          isActive: session.router.at("folio"),
          onclick: () => session.toggleFolio(),
          icon: BooksIcon,
          reviewCount: reviewInboxCount,
          reviewLabel: `${reviewInboxCount} ${reviewInboxCount === 1 ? "work needs" : "works need"} your review`,
          countTestId: "work-review-inbox-count",
        };
      case "projects":
        return {
          label: "Projects",
          shortcut: comboHint("global.toggle-projects"),
          isActive: session.router.at("projects"),
          onclick: () => session.toggleProjects(),
          icon: ProjectsIcon,
        };
      case "automations":
        return {
          label: "Automations",
          shortcut: comboHint("global.toggle-automations"),
          isActive: session.router.at("automations"),
          onclick: () => session.toggleAutomations(),
          icon: WorkflowIcon,
        };
      case "insights":
        return {
          label: "Insights",
          shortcut: comboHint("global.toggle-insights"),
          isActive: session.router.at("insights"),
          onclick: () => session.toggleInsights(),
          icon: ActivityIcon,
        };
      case "prs":
        return {
          label: "Pull requests",
          isActive: session.router.at("prs"),
          onclick: togglePrs,
          icon: GitPullRequestIcon,
          reviewCount: needsReviewCount,
          reviewLabel: `${needsReviewCount} ${needsReviewCount === 1 ? "needs" : "need"} your review`,
        };
      case "tasks":
        return {
          label: "Issues",
          shortcut: comboHint("global.toggle-tasks"),
          isActive: session.router.at("tasks"),
          onclick: () => session.toggleTasks(),
          icon: IssueOpenedIcon,
        };
      case "browser":
        return {
          label: "Browser",
          isActive: session.router.companionSurface?.name === "browser",
          onclick: () => session.openBrowser(),
          icon: BrowserIcon,
        };
      case "search":
        return {
          label: "Search",
          shortcut: comboHint("global.session-picker"),
          isActive: false,
          onclick: () => window.dispatchEvent(new CustomEvent("solus:toggle-session-picker")),
          icon: SearchIcon,
        };
    }
  }

  function isAppOnScreen(row: AppRow): boolean {
    const destination = session.router.destination;
    if (destination.name !== "app") return false;
    const { serverId, slug } = destination.params;
    return (serverId === undefined || serverId === row.serverId) && (slug === row.app.slug || slug === row.app.id);
  }

  function appButton(row: AppRow): PlaceButton {
    const isActive = isAppOnScreen(row);
    return {
      label: row.app.name,
      isActive,
      onclick: () => {
        if (!isActive) {
          session.openApp(row.serverId, row.app.slug, "leading");
          return;
        }
        session.router.close("app");
        requestInputFocus();
      },
      monogram: appMonogram(row.app.name),
      monogramHue: appTileHue(row.app),
      iconUrl: appIconsStore.urlFor(row.serverId, row.app),
    };
  }


  let menuOpen = $state(false);
  let menuAnchor = $state<PanelMenuAnchor | null>(null);
  let menuTarget = $state<SidebarPlacesMenuTarget | null>(null);

  function targetOf(element: EventTarget | null): SidebarPlacesMenuTarget | null {
    const row = element instanceof Element ? element.closest<HTMLElement>("[data-place-index], [data-app-index]") : null;
    if (!row) return null;
    if (row.dataset.placeIndex !== undefined) return placeMenuTarget(places, Number(row.dataset.placeIndex));
    const pinned = pinnedApps.map(({ pin, row: app }) => ({ pin, label: app.app.name }));
    return appMenuTarget(pinned, Number(row.dataset.appIndex));
  }

  function isTextField(element: EventTarget | null): boolean {
    return element instanceof Element && !!element.closest("input, textarea, [contenteditable]");
  }

  function openMenuAt(event: MouseEvent) {
    if (isGuest || isTextField(event.target)) return;
    event.preventDefault();
    menuTarget = targetOf(event.target);
    menuAnchor = pointAnchor(event.clientX, event.clientY);
    menuOpen = true;
  }

  function openMenuFromKeyboard(event: KeyboardEvent) {
    if (isGuest || isTextField(event.target) || (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey))) return;
    event.preventDefault();
    menuTarget = targetOf(event.target);
    menuAnchor = event.target instanceof HTMLElement ? event.target : null;
    menuOpen = true;
  }


  let dragged = $state<{ kind: "place"; id: SidebarPlaceId } | { kind: "app"; pin: SidebarAppPin } | null>(null);

  function startDrag(event: DragEvent, item: NonNullable<typeof dragged>) {
    if (isGuest) return;
    dragged = item;
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  let column = $state<HTMLElement | null>(null);
  let dropGap = $state<number | null>(null);
  let dropLineTop = $state<number | null>(null);

  function groupButtons(kind: "place" | "app"): DOMRect[] {
    const selector = kind === "place" ? "[data-place-index]" : "[data-app-index]";
    return column ? [...column.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()) : [];
  }

  function dragOverColumn(event: DragEvent) {
    if (!dragged || !column) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const buttons = groupButtons(dragged.kind);
    dropGap = insertionIndex(buttons, event.clientY);
    const lineY = dropLineY(buttons, dropGap);
    dropLineTop = lineY === null ? null : lineY - column.getBoundingClientRect().top;
  }

  function leaveColumn(event: DragEvent) {
    if (event.relatedTarget instanceof Node && column?.contains(event.relatedTarget)) return;
    dropGap = null;
    dropLineTop = null;
  }

  function dropOnColumn(event: DragEvent) {
    if (!dragged || dropGap === null) return;
    event.preventDefault();
    if (dragged.kind === "place") {
      const shown = places.map((place) => place.id);
      const target = dropTargetAt(shown, shown.indexOf(dragged.id), dropGap);
      if (target) settings.setPersonal("sidebarPlaces", withPlaceMoved(settings.sidebarPlaces, dragged.id, target));
    } else {
      const shown = pinnedApps.map(({ pin }) => pin);
      const draggedPin = dragged.pin;
      const target = dropTargetAt(shown, shown.findIndex((pin) => isSamePin(pin, draggedPin)), dropGap);
      if (target) settings.setPersonal("sidebarApps", withAppMoved(settings.sidebarApps, draggedPin, target));
    }
    endDrag();
  }

  function endDrag() {
    dragged = null;
    dropGap = null;
    dropLineTop = null;
  }
</script>

{#snippet place(button: PlaceButton)}
  {@const Icon = button.icon}
  {@const reviewCount = button.reviewCount ?? 0}
  <TooltipUI.Root>
    <TooltipUI.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label={reviewCount > 0 ? `${button.label}, ${button.reviewLabel}` : button.label}
          aria-current={button.isActive ? "page" : undefined}
          class="relative size-8 rounded-lg text-[color-mix(in_oklch,var(--foreground)_65%,transparent)] hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] hover:text-foreground pointer-coarse:tap-area {button.isActive
            ? 'bg-card text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_10%,transparent),0_2px_6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] hover:bg-card dark:bg-[color-mix(in_oklch,var(--card)_94%,white)] dark:hover:bg-[color-mix(in_oklch,var(--card)_94%,white)]'
            : ''}"
          onclick={button.onclick}
        >
          {#if Icon}
            <Icon size={16} />
          {:else}
            <AppTile monogram={button.monogram ?? "?"} hue={button.monogramHue ?? 0} iconUrl={button.iconUrl} />
          {/if}
          {#if reviewCount > 0}
            <span
              class="pointer-events-none absolute top-0.5 right-0.5 text-[0.5625rem] leading-none font-medium text-muted-foreground tabular-nums opacity-70"
              data-testid={button.countTestId}
              aria-hidden="true">{reviewCount > 99 ? "99+" : reviewCount}</span
            >
          {/if}
        </Button>
      {/snippet}
    </TooltipUI.Trigger>
    <TooltipUI.Content
      side="right"
      value={{ label: reviewCount > 0 ? `${button.label} · ${button.reviewLabel}` : button.label, shortcut: button.shortcut }}
    />
  </TooltipUI.Root>
{/snippet}

<div
  bind:this={column}
  class="relative flex w-11 shrink-0 flex-col items-center gap-1 pb-2"
  role="presentation"
  oncontextmenu={openMenuAt}
  onkeydown={openMenuFromKeyboard}
  ondragover={dragOverColumn}
  ondragleave={leaveColumn}
  ondrop={dropOnColumn}
>
  {#if dropLineTop !== null}
    <div
      class="pointer-events-none absolute inset-x-2 z-10 flex -translate-y-1/2 items-center animate-in fade-in duration-100 motion-reduce:animate-none"
      style:top="{dropLineTop}px"
      aria-hidden="true"
    >
      <span class="size-1.5 shrink-0 rounded-full border-[1.5px] border-[color-mix(in_oklch,var(--color-primary)_65%,white)] bg-sidebar"></span>
      <span class="h-[1.5px] flex-1 rounded-r-full bg-[linear-gradient(to_right,color-mix(in_oklch,var(--color-primary)_65%,white),color-mix(in_oklch,var(--color-primary)_20%,transparent))]"></span>
    </div>
  {/if}
  <div
    class="pointer-events-none absolute inset-y-0 right-0 w-[0.03125rem] bg-[linear-gradient(to_bottom,transparent,var(--color-sidebar-border)_0.5rem,var(--color-sidebar-border)_calc(100%-3.5rem),transparent)]"
    aria-hidden="true"
  ></div>
  <div class="flex min-h-0 flex-col items-center gap-0.5 pointer-coarse:gap-2">
    <nav aria-label="Places" class="flex flex-col items-center gap-0.5 pointer-coarse:gap-2">
      {@render place({ label: "Sessions", isActive: atSessions, onclick: showSessions, icon: SessionsIcon })}
      {#each places as item, index (item.id)}
        <div
          role="presentation"
          data-place-index={index}
          draggable={!isGuest}
          class="flex {dragged?.kind === 'place' && dragged.id === item.id ? 'opacity-50' : ''}"
          ondragstart={(event) => startDrag(event, { kind: "place", id: item.id })}
          ondragend={endDrag}
        >
          {@render place(placeButton(item.id))}
        </div>
      {/each}
    </nav>
    {#if pinnedApps.length > 0}
      <div role="separator" aria-orientation="horizontal" class="my-1 h-px w-5 shrink-0 bg-sidebar-border"></div>
      <nav
        aria-label="Pinned apps"
        class="flex min-h-0 w-11 flex-col items-center gap-0.5 overflow-y-auto pt-0.5 pb-2.5 [scrollbar-width:none] pointer-coarse:gap-2"
        data-testid="sidebar-pinned-apps"
      >
        {#each pinnedApps as { pin, row }, index (`${pin.host}\n${pin.appId}`)}
          <div
            role="presentation"
            data-app-index={index}
            draggable="true"
            class="flex {dragged?.kind === 'app' && isSamePin(dragged.pin, pin) ? 'opacity-50' : ''}"
            ondragstart={(event) => startDrag(event, { kind: "app", pin })}
            ondragend={endDrag}
          >
            {@render place(appButton(row))}
          </div>
        {/each}
      </nav>
    {/if}
  </div>
  <div class="mt-auto flex flex-col items-center gap-0.5 pointer-coarse:gap-2">
    <div role="group" aria-label="Settings and account" class="flex shrink-0 flex-col items-center gap-[inherit]">
      <SidebarAccountFooter />
    </div>
  </div>
</div>

<SidebarPlacesMenu bind:open={menuOpen} anchor={menuAnchor} target={menuTarget} />
