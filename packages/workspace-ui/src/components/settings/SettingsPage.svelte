<script lang="ts">
  import HostPinItem from "../servers/HostPinItem.svelte";
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import { GitPullRequestIcon } from "../ui/octicons";
  import { isSolusApiId } from "@solus/contracts/uplink";
  import { onDestroy, tick, untrack, type Component } from "svelte";
  import { isCompactPane } from "../../lib/pane-width";
  import {
    Menu as MenuIcon,
    X as XIcon,
    ArrowLeft as ArrowLeftIcon,
    SlidersHorizontal as SlidersHorizontalIcon,
    Wrench as WrenchIcon,
    Sparkles as SparkleIcon,
    Monitor as HostsIcon,
    Keyboard as KeyboardIcon,
    Mic as MicrophoneIcon,
    Binoculars as BinocularsIcon,
    Cpu as ProvidersIcon,
    Gauge as UsageIcon,
    MessagesSquare as SessionsIcon,
    MessageSquareText as ChatIcon,
    Radio as BroadcastIcon,
    FlaskConical as FlaskIcon,
    ChevronDown as CaretDownIcon,
    Bell as BellIcon,
    Palette as PaletteIcon,
    Smartphone as SmartphoneIcon,
    Contact as AgentProfileIcon,
    Server as HostIcon,
    Plug as PlugIcon,
    Blocks as McpIcon,
    Webhook as WebhookIcon,
    KeyRound as VaultIcon,
    Share2 as SharingIcon,
    Cloud as SolusCloudIcon,
  } from "@lucide/svelte";
  import {
    getWorkspaceContext,
    getSettingsContext,
    serversStore,
    agentProfileLocalStore,
    accountStore,
    runtime,
  } from "../../contexts";
  import {
    settingsNavGroups,
    settingsNavTabId,
    settingsTabShown,
    type SettingsNavGroup,
  } from "./lib/settings-nav";
  import type { SettingsTab } from "../../contexts/workspace/routing/route-registry";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import * as Breadcrumb from "../ui/breadcrumb";
  import { Button } from "../ui/button";
  import { PAGE_SOFT_ICON_BTN } from "../../lib/page-chrome";
  import { SearchField } from "../ui/search-field";
  import SettingsSections from "./SettingsSections.svelte";
  import SettingsUpdateButton from "./SettingsUpdateButton.svelte";
  import { mcpStore } from "../../contexts/mcp";
  import {
    mcpSearchWords as mcpSearch,
    analyticsSearchWords as analyticsSearch,
    accountSearchWords as accountSearch,
    agentProfileSearchWords as agentProfileSearch,
    hostSearchWords as hostSearch,
    organizationSearchWords as organizationSearch,
    policySearchWords as policySearch,
    webhooksSearchWords as webhooksSearch,
    vaultSearchWords as vaultSearch,
    usageSearchWords as usageSearch,
    sharingSearchWords as sharingSearch,
    solusCloudSearchWords as solusCloudSearch,
  } from "./lib/settings-search-data";
  import {
    dataMatches,
    wordsMatch,
    settingsPageMatches,
    settingsPageQuery,
  } from "./lib/settings-search";
  import RunOnPicker from "../servers/RunOnPicker.svelte";
  import HostRowContent from "../servers/HostRowContent.svelte";
  import { hostRowForId } from "../servers/lib/host-row";
  import { openFolder } from "../../contexts/workspace/run-location";
  import SettingsProjectScope from "./SettingsProjectScope.svelte";
  import { settingsHostPage, supportsProjectScope } from "./lib/settings-scope";
  import { agentProfileSearchWords } from "./agent-profile/lib/agent-profile-entries";
  import { settingsHost } from "./lib/settings-host.svelte";
  import {
    chosenSettingsHostId,
    settingsHostOrder,
  } from "./lib/settings-hosts";
  import { requestInputFocus } from "../../lib/inputFocus";
  import * as Sidebar from "../ui/sidebar";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { hosts } from "../../contexts/hosts/hosts.svelte";
  import { runHost } from "../../contexts/workspace/run-location";

  let { onClose }: { onClose: () => void } = $props();

  const session = getWorkspaceContext();
  const settings = getSettingsContext();
  let searchQuery = $state("");
  let compact = $state(false);
  let menuOpen = $state(false);

  function tabMatchesSearch(tab: TabMeta, query: string): boolean {
    return (
      settingsPageMatches(tab.id, query) ||
      wordsMatch(query, [
        tab.label,
        tab.description,
        ...(hasSearchWords(tab.id) ? SEARCH_WORDS[tab.id] : []),
      ]) ||
      (tab.id === "mcp" && wordsMatch(query, mcpStore.integrations.names())) ||
      (tab.id === "agent-profile" &&
        wordsMatch(
          query,
          agentProfileSearchWords(agentProfileLocalStore.entries),
        )) ||
      dataMatches(tab.id, query, settings.keybindings)
    );
  }

  function setSearchQuery(query: string) {
    searchQuery = query;
    if (menuOpen || !query || searchedTabs.some((t) => t.id === activeNavTabId)) return;
    const first = searchedTabs[0];
    if (first) selectTab(first.id);
  }

  interface TabMeta {
    id: SettingsTab;
    label: string;
    description: string;
    icon: Component<{ size?: number; class?: string; strokeWidth?: number }>;
    group: SettingsNavGroup;
  }

  const ALL_TABS: TabMeta[] = [
    {
      id: "general",
      label: "General",
      description:
        "Project folders, session names, applications, and updates.",
      icon: SlidersHorizontalIcon,
      group: "Preferences",
    },
    {
      id: "appearance",
      label: "Appearance",
      description: "Theme, typefaces, and text sizes on this device.",
      icon: PaletteIcon,
      group: "Preferences",
    },
    {
      id: "chat",
      label: "Chat",
      description: "Responses, tool activity, and the input bar.",
      icon: ChatIcon,
      group: "Preferences",
    },
    {
      id: "notifications",
      label: "Notifications",
      description: "Which events notify you, and how.",
      icon: BellIcon,
      group: "Preferences",
    },
    {
      id: "keybindings",
      label: "Keybindings",
      description: "Keyboard shortcuts on this device.",
      icon: KeyboardIcon,
      group: "Preferences",
    },
    {
      id: "voice",
      label: "Voice",
      description: "Raw audio, dictation, custom dictionary, and the voice model.",
      icon: MicrophoneIcon,
      group: "Preferences",
    },
    {
      id: "providers",
      label: "Providers",
      description:
        "Provider setup and default models.",
      icon: ProvidersIcon,
      group: "Agents",
    },
    {
      id: "usage",
      label: "Usage",
      description:
        "Remaining quota and pace across your hosts.",
      icon: UsageIcon,
      group: "Agents",
    },
    {
      id: "sessions",
      label: "Sessions",
      description: "New-session defaults, model routing, and delegation.",
      icon: SessionsIcon,
      group: "Agents",
    },
    {
      id: "agent-profile",
      label: "Agent profile",
      description:
        "Your instructions, skills, and MCP servers on every host.",
      icon: AgentProfileIcon,
      group: "Agents",
    },
    {
      id: "tools",
      label: "Tools",
      description: "Agent tools and code intelligence.",
      icon: WrenchIcon,
      group: "Agents",
    },
    {
      id: "mcp",
      label: "Data connectors",
      description: "MCP servers whose tools your agents can use.",
      icon: McpIcon,
      group: "Agents",
    },
    {
      id: "skills",
      label: "Skills",
      description: "Find and manage global skills on each host.",
      icon: SparkleIcon,
      group: "Agents",
    },
    {
      id: "devices",
      label: "Devices",
      description:
        "iOS Simulators, Android Emulators, and agent access.",
      icon: SmartphoneIcon,
      group: "Agents",
    },
    {
      id: "source-control",
      label: "Source Control",
      description: "Repository integrations and generated Git writing.",
      icon: GitPullRequestIcon,
      group: "Code",
    },
    {
      id: "review",
      label: "Review companion",
      description: "How review guides are made, and by which agent.",
      icon: BinocularsIcon,
      group: "Code",
    },
    {
      id: "api-access",
      label: "Hosts",
      description:
        "The computers your agents run on.",
      icon: HostsIcon,
      group: "Connections",
    },
    {
      id: "sharing",
      label: "Sharing & access",
      description:
        "Apps and devices that can use your hosts.",
      icon: SharingIcon,
      group: "Connections",
    },
    {
      id: "account",
      label: "Solus Cloud",
      description:
        "Your account, sync, cloud hosts, organization, and policies.",
      icon: SolusCloudIcon,
      group: "Connections",
    },
    {
      id: "integrations",
      label: "Integrations",
      description: "Accounts Solus acts on your behalf with.",
      icon: PlugIcon,
      group: "Connections",
    },
    {
      id: "vault",
      label: "Vault",
      description:
        "Credentials agents and apps use without seeing them.",
      icon: VaultIcon,
      group: "Connections",
    },
    {
      id: "webhooks",
      label: "Webhooks",
      description: "Let other services start agent work on your hosts.",
      icon: WebhookIcon,
      group: "Connections",
    },
    {
      id: "host",
      label: "Host",
      description:
        "Settings for all work on the selected host.",
      icon: HostIcon,
      group: "More",
    },
    {
      id: "telemetry",
      label: "Telemetry",
      description:
        "Usage analytics and OpenTelemetry export.",
      icon: BroadcastIcon,
      group: "More",
    },
    {
      id: "experimental",
      label: "Experimental",
      description: "Beta features that may change or go away.",
      icon: FlaskIcon,
      group: "More",
    },
  ];

  const SEARCH_WORDS = {
    account: [...accountSearch, ...solusCloudSearch, ...organizationSearch, ...policySearch],
    "agent-profile": agentProfileSearch,
    organization: organizationSearch,
    policy: policySearch,
    voice: [
      "raw audio",
      "microphone",
      "recording",
      "dictation",
      "dictionary",
      "custom words",
      "vocabulary",
      "aliases",
      "spelling",
      "transcription",
    ],
    integrations: [
      "integration",
      "github",
      "atlassian",
      "jira",
      "linear",
      "account",
      "accounts",
    ],
    mcp: [...mcpSearch, "google", "drive", "atlassian", "jira", "confluence"],
    providers: [
      "claude",
      "claude code",
      "codex",
      "agent",
      "harness",
      "seat",
      "sign in",
      "login",
      "cli",
      "default",
      "default model",
      "model options",
      "model",
      "reasoning",
      "context",
      "fast",
      "instructions",
      "project",
      "projects",
      "override",
    ],
    usage: usageSearch,
    telemetry: analyticsSearch,
    "api-access": [
      "pin host",
      "hide host",
      "hidden hosts",
      "show hidden hosts",
    ],
    host: hostSearch,
    webhooks: webhooksSearch,
    vault: vaultSearch,
    sharing: sharingSearch,
  } satisfies Partial<Record<SettingsTab, readonly string[]>>;

  function hasSearchWords(tab: SettingsTab): tab is keyof typeof SEARCH_WORDS {
    return Object.hasOwn(SEARCH_WORDS, tab);
  }

  const activeNavTabId = $derived(settingsNavTabId(session.settingsTab));

  const tabs = $derived(
    ALL_TABS.filter((t) => settingsTabShown(t.id, accountStore.isSignedIn)),
  );

  const searchedTabs = $derived(
    searchQuery ? tabs.filter((t) => tabMatchesSearch(t, searchQuery)) : tabs,
  );

  const groupedTabs = $derived(
    settingsNavGroups(searchedTabs, accountStore.isSignedIn),
  );

  const activeTabMeta = $derived(
    ALL_TABS.find((t) => t.id === activeNavTabId) ?? tabs[0],
  );
  const pageQuery = $derived(
    !compact &&
      searchQuery &&
      !wordsMatch(searchQuery, [activeTabMeta.label, activeTabMeta.description])
      ? settingsPageQuery(activeNavTabId, searchQuery)
      : "",
  );
  const personalHostFramedTab = $derived(
    !settings.personal.isSignedIn &&
      (session.settingsTab === "appearance" ||
        session.settingsTab === "chat" ||
        session.settingsTab === "notifications" ||
        session.settingsTab === "review" ||
        session.settingsTab === "telemetry" ||
        session.settingsTab === "experimental"),
  );
  const hostFramedTab = $derived(
    personalHostFramedTab ||
      session.settingsTab === "general" ||
      session.settingsTab === "sessions" ||
      session.settingsTab === "host" ||
      session.settingsTab === "source-control" ||
      session.settingsTab === "providers" ||
      session.settingsTab === "tools" ||
      session.settingsTab === "integrations" ||
      session.settingsTab === "mcp" ||
      session.settingsTab === "skills" ||
      session.settingsTab === "devices" ||
      session.settingsTab === "sharing" ||
      session.settingsTab === "cloud" ||
      session.settingsTab === "policy" ||
      session.settingsTab === "voice" ||
      session.settingsTab === "telemetry" ||
      session.settingsTab === "webhooks" ||
      session.settingsTab === "vault",
  );
  const settingsHosts = $derived.by(() => {
    void serversStore.servers;
    const activeTabId = session.activeTabId;
    const serverIds = serverConnections
      .serverIds()
      .filter((serverId) => !isSolusApiId(serverId));
    return settingsHostOrder(serverIds, [
      activeTabId ? runHost(session.runFor(activeTabId)) : undefined,
      hosts.device?.id,
    ]).map((serverId) => ({
      serverId,
      label: hosts.get(serverId).name ?? serverId,
      address: serversStore.sameNameAddress(serverId),
    }));
  });
  const linkedHostId = $derived(
    session.settingsTab === "sharing" || session.settingsTab === "cloud"
      ? session.router.params("settings")?.host
      : undefined,
  );
  const selectedSettingsHost = $derived.by(() => {
    const serverId = chosenSettingsHostId(
      settingsHosts.map((host) => host.serverId),
      [
        linkedHostId,
        settingsHost.isAllServers ? undefined : settingsHost.serverId,
      ],
    );
    return settingsHosts.find((host) => host.serverId === serverId) ?? null;
  });
  const allowsAllServers = $derived(
    settingsHostPage(session.settingsTab) !== "one-server",
  );
  const showsAllServers = $derived(
    allowsAllServers &&
      settingsHost.isAllServers &&
      !linkedHostId &&
      settingsHosts.length > 1,
  );
  const scopedSettingsHosts = $derived(
    showsAllServers
      ? settingsHosts
      : selectedSettingsHost
        ? [selectedSettingsHost]
        : [],
  );
  $effect(() => {
    const serverId = settings.personal.isSignedIn
      ? null
      : (selectedSettingsHost?.serverId ?? null);
    untrack(() => settings.personal.showSettingsHost(serverId));
  });
  onDestroy(() => settings.personal.showSettingsHost(null));

  const selectedSettingsApi = $derived(
    selectedSettingsHost
      ? serverConnections.apiFor(selectedSettingsHost.serverId)
      : null,
  );

  $effect(() => {
    const serverId = selectedSettingsHost?.serverId;
    if (!serverId) return;
    return untrack(() => mcpStore.integrations.watch(serverId));
  });

  let searchInputEl = $state<HTMLInputElement | null>(null);
  let menuButton = $state<HTMLButtonElement | null>(null);
  let panel = $state<HTMLDivElement | null>(null);

  function resizePage({ width }: DOMRectReadOnly) {
    const next = isCompactPane(width);
    if (compact === next) return;
    compact = next;
    menuOpen = false;
    searchQuery = "";
  }

  async function showNavigation(focusSearch = !runtime.shouldSuppressFocus) {
    menuOpen = compact;
    await tick();
    if (focusSearch) searchInputEl?.focus({ preventScroll: true });
  }

  function dismissNavigation() {
    menuOpen = false;
    searchQuery = "";
    menuButton?.focus({ preventScroll: true });
  }

  function focusOnOpen(element: HTMLElement) {
    element.focus({ preventScroll: true });
    if (untrack(() => runtime.shouldSuppressFocus)) return;
    element
      .querySelector<HTMLInputElement>('[data-slot="sidebar-header"] input')
      ?.focus({ preventScroll: true });
  }

  function goBack() {
    if (session.settingsTab === "api-access" && connectionsNav.isOnPage) {
      connectionsNav.back();
      return;
    }
    onClose();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      if (searchQuery) {
        e.preventDefault();
        searchQuery = "";
        return;
      }
      e.preventDefault();
      if (menuOpen) dismissNavigation();
      else onClose();
    }
    if (!openHostLabel && (e.metaKey || e.ctrlKey) && e.key === "f") {
      e.preventDefault();
      void showNavigation(true);
    }
  }

  const openHostLabel = $derived(
    session.settingsTab !== "api-access"
      ? null
      : connectionsNav.isAdding
        ? "Add a machine"
        : connectionsNav.hostId
          ? (serversStore.servers.find(
              (server) => server.id === connectionsNav.hostId,
            )?.label ?? null)
          : null,
  );

  function selectFolderScope(projectCwd: string | null) {
    session.router.navigate(
      {
        name: "settings",
        params: {
          tab: session.settingsTab,
          projectCwd: projectCwd ?? undefined,
        },
      },
      { replace: true },
    );
  }

  function selectProjectScope(projectId: string | null) {
    session.router.navigate(
      {
        name: "settings",
        params: { tab: session.settingsTab, project: projectId ?? undefined },
      },
      { replace: true },
    );
  }

  function selectHost(serverId: string | null) {
    if (serverId === null) {
      settingsHost.pick(null);
      return;
    }
    if (session.settingsTab === "sharing" || session.settingsTab === "cloud")
      session.router.navigate(
        {
          name: "settings",
          params: { tab: session.settingsTab, host: serverId },
        },
        { replace: true },
      );
    else if (selectedSettingsHost?.serverId !== serverId)
      selectFolderScope(null);
    settingsHost.pick(serverId);
  }

  async function selectTab(tab: SettingsTab) {
    const changed = tab !== activeNavTabId;
    if (menuOpen) dismissNavigation();
    session.selectSettingsTab(tab);
    connectionsNav.back();
    if (changed) {
      await tick();
      panel?.scrollTo({ top: 0 });
    }
  }
</script>

{#snippet backButton()}
  <button
    type="button"
    onclick={goBack}
    aria-label={openHostLabel ? "Back to Hosts" : "Back to workspace"}
    title={openHostLabel ? "Back to Hosts" : "Back to workspace"}
    class={PAGE_SOFT_ICON_BTN}
  >
    <ArrowLeftIcon size={16} strokeWidth={1.5} />
  </button>
{/snippet}

{#snippet scopeControl()}
  {#if supportsProjectScope(session.settingsTab) && selectedSettingsHost && selectedSettingsApi}
    <div
      class="flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2 text-base font-medium text-foreground"
    >
      <SettingsProjectScope
        serverId={selectedSettingsHost.serverId}
        api={selectedSettingsApi}
        projectCwd={session.settingsProjectCwd}
        onSelect={selectFolderScope}
        onHostSelect={selectHost}
        projectId={session.settingsScopeProjectId}
        onSelectProject={session.settingsTab === "mcp"
          ? selectProjectScope
          : undefined}
      />
      <span>on</span>
      <RunOnPicker
        run={{
          ...session.defaultRunConfig,
          location: openFolder(session.defaultRunConfig.location, {
            serverId: selectedSettingsHost.serverId,
            path: session.settingsProjectCwd ?? "~",
          }),
        }}
        requesterId="settings-scope"
        variant="scope"
        settingsHostIds={settingsHosts.map((host) => host.serverId)}
        onSelectSettingsHost={selectHost}
        onRun={() => {}}
        onDismiss={() => {}}
      />
    </div>
  {/if}
{/snippet}

{#snippet hostFrame()}
  {#if selectedSettingsHost}
    <DropdownMenu.Root
      onOpenChange={(next) => {
        if (!next) requestInputFocus();
      }}
    >
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="sm"
            class="h-6.5 min-w-0 shrink gap-1.5 pointer-coarse:tap-area rounded-full bg-background px-2.5 text-workspace-chrome font-normal text-foreground shadow-[0_0_0_0.5px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_1px_6px_color-mix(in_oklch,var(--foreground)_6%,transparent)] transition-colors hover:bg-[var(--wash-1)] dark:hover:bg-[var(--wash-1)] aria-expanded:bg-[var(--wash-1)] dark:aria-expanded:bg-[var(--wash-1)]"
            aria-label="Settings host"
          >
            <span class="truncate">
              {showsAllServers ? "On all servers" : `On ${selectedSettingsHost.label}`}
            </span>
            {#if selectedSettingsHost.address && !showsAllServers}
              <span class="max-w-40 truncate text-muted-foreground @max-[48rem]/pane:hidden"
                >{selectedSettingsHost.address}</span
              >
            {/if}
            {#if settingsHosts.length > 1}
              <CaretDownIcon size={15} strokeWidth={1.5} class="opacity-60" />
            {/if}
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        side="bottom"
        align="end"
        sideOffset={6}
        class="w-[min(16rem,calc(100vw-2rem))]"
      >
        <DropdownMenu.RadioGroup
          value={showsAllServers ? "" : selectedSettingsHost.serverId}
        >
          {#if allowsAllServers && settingsHosts.length > 1}
            <DropdownMenu.RadioItem value="" onSelect={() => selectHost(null)}
              >All servers</DropdownMenu.RadioItem
            >
            <DropdownMenu.Separator />
          {/if}
          {#each hostDisplay.rows(settingsHosts, (host) => host.serverId) as host (host.serverId)}
            <div class="group/host-row flex items-center">
              <DropdownMenu.RadioItem
                class="min-w-0 flex-1 pr-2.5 [&_[data-slot=dropdown-menu-radio-item-indicator]]:hidden"
                value={host.serverId}
                onSelect={() => selectHost(host.serverId)}
              >
                <HostRowContent
                  row={{
                    ...hostRowForId(host.serverId, host.label, serversStore),
                    detail: host.address,
                  }}
                />
              </DropdownMenu.RadioItem>
              <HostPinItem hostId={host.serverId} label={host.label} current={!showsAllServers && host.serverId === selectedSettingsHost.serverId} />
            </div>
          {/each}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  role="region"
  aria-label="Settings content"
  data-slot="settings-page"
  tabindex="-1"
  bind:contentRect={null, resizePage}
  {@attach focusOnOpen}
  onkeydown={handleKeydown}
  class="settings-controls flex h-full w-full min-w-0 overflow-hidden @max-[48rem]/pane:flex-col-reverse text-workspace-chrome outline-none [&_button]:text-[length:inherit]"
>
  <Sidebar.Provider
    open={true}
    class={[
      "w-60 shrink-0 @max-[48rem]/pane:w-full @max-[48rem]/pane:flex-1",
      !menuOpen && "@max-[48rem]/pane:hidden",
      openHostLabel && "hidden",
    ]}
  >
    <Sidebar.Root
      role="navigation"
      aria-label="Settings"
      collapsible="none"
      class="relative bg-background @min-[48rem]/pane:border-r @min-[48rem]/pane:border-r-sidebar-border/50 @min-[48rem]/pane:bg-(--solus-sidebar-bg-left)"
    >
      <Sidebar.Header class="gap-3 px-4 pt-5 pb-3 @max-[48rem]/pane:pt-3">
        <h2
          class="px-[0.625rem] text-lg font-semibold @max-[48rem]/pane:hidden tracking-[-0.01em] text-foreground"
        >
          Settings
        </h2>
        <SearchField
          bind:ref={searchInputEl}
          bind:value={() => searchQuery, setSearchQuery}
          placeholder="Search settings"
          class="w-full basis-auto rounded-lg @max-[48rem]/pane:bg-muted @max-[48rem]/pane:py-2.5 border-transparent bg-transparent px-3 py-1.5 transition-[background-color] duration-150 hover:bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)] focus-within:border-transparent focus-within:bg-[color-mix(in_oklch,var(--foreground)_4%,transparent)] [&_input]:text-workspace-chrome"
        />
      </Sidebar.Header>
      <Sidebar.Content
        class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-4 px-[1.1875rem] pb-4"
      >
        {#if searchedTabs.length === 0}
          <p
            class="px-[0.625rem] py-2 text-workspace-chrome text-muted-foreground"
          >
            No settings match
          </p>
        {/if}
        {#each groupedTabs as section (section.group)}
          <Sidebar.Group class="p-0">
            <Sidebar.GroupLabel
              class={section.headingHidden
                ? "sr-only"
                : "h-8 pr-2.5 pl-[0.625rem] text-workspace-chrome font-normal text-muted-foreground"}
              >{section.group}</Sidebar.GroupLabel
            >
            <Sidebar.GroupContent>
              <Sidebar.Menu class="gap-px">
                {#each section.items as tab (tab.id)}
                  {@const Icon = tab.icon}
                  {@const active = activeNavTabId === tab.id}
                  <Sidebar.MenuItem>
                    <Sidebar.MenuButton
                      type="button"
                      isActive={active}
                      class="group flex h-8 @max-[48rem]/pane:h-11 w-full cursor-pointer items-center gap-[0.625rem] rounded-lg px-[0.625rem] text-left text-foreground transition-[color,background] duration-150 hover:bg-sidebar-accent data-[active=true]:bg-sidebar-accent data-[active=true]:font-normal"
                      aria-current={active ? "page" : undefined}
                      onclick={() => selectTab(tab.id)}
                    >
                      <span class="flex shrink-0 items-center"
                        ><Icon size={16} /></span
                      >
                      <span
                        class="min-w-0 flex-1 overflow-hidden text-left text-workspace-chrome text-ellipsis whitespace-nowrap"
                        >{tab.label}</span
                      >
                      {#if tab.id === "mcp" && mcpStore.integrations.attentionCount > 0}<span
                          class="shrink-0 text-xs text-muted-foreground opacity-60 tabular-nums"
                          aria-label="{mcpStore.integrations
                            .attentionCount} MCP servers need attention"
                          >{mcpStore.integrations.attentionCount}</span
                        >{/if}
                    </Sidebar.MenuButton>
                  </Sidebar.MenuItem>
                {/each}
              </Sidebar.Menu>
            </Sidebar.GroupContent>
          </Sidebar.Group>
        {/each}
      </Sidebar.Content>
    </Sidebar.Root>
  </Sidebar.Provider>

  <div class="group/settings-content relative flex min-w-0 flex-col overflow-hidden {menuOpen ? 'h-12 shrink-0' : 'flex-1'}">
    <div
      class="pointer-events-none absolute inset-x-0 top-0 z-[2] h-20 @max-[48rem]/pane:hidden"
      style="background:linear-gradient(to bottom, var(--background) 56%, transparent)"
      aria-hidden="true"
    ></div>
    <header
      class="inset-x-0 top-0 z-[3] flex h-12 shrink-0 items-center justify-between gap-3 px-5 @min-[48rem]/pane:absolute @max-[48rem]/pane:border-b @max-[48rem]/pane:border-border/60 @max-[48rem]/pane:px-4"
    >
      <div class="flex min-w-0 items-center gap-2.5 {openHostLabel ? '' : '@max-[48rem]/pane:shrink-0'}">
        {#if openHostLabel}{@render backButton()}{/if}
        {#if !openHostLabel}
          <Button
            bind:ref={menuButton}
            variant="ghost"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Back to " + activeTabMeta.label : "Settings sections"}
            onclick={() => menuOpen ? dismissNavigation() : showNavigation()}
            class="-ml-2 h-10 gap-2 pl-2 pr-3 @min-[48rem]/pane:hidden"
          >
            {#if menuOpen}
              <ArrowLeftIcon class="size-4" /> Back
            {:else}
              <MenuIcon class="size-4" /> Settings
            {/if}
          </Button>
          <p class="truncate text-workspace-chrome text-muted-foreground @max-[48rem]/pane:hidden">
            Settings / {activeTabMeta.label}
          </p>
        {/if}
        {#if openHostLabel}
          <Breadcrumb.Root class="min-w-0">
            <Breadcrumb.List
              class="gap-2 min-w-0 flex-nowrap text-workspace-chrome"
            >
              <Breadcrumb.Item class="min-w-0">
                <Breadcrumb.Link class="truncate">
                  {#snippet child({ props })}
                    <button
                      class={props.class}
                      data-slot="breadcrumb-link"
                      type="button"
                      onclick={() => connectionsNav.back()}
                      >{activeTabMeta.label}</button
                    >
                  {/snippet}
                </Breadcrumb.Link>
              </Breadcrumb.Item>
              <Breadcrumb.Separator class="opacity-50"
                >&#8260;</Breadcrumb.Separator
              >
              <Breadcrumb.Item class="min-w-0">
                <Breadcrumb.Page class="font-medium truncate text-foreground "
                  >{openHostLabel}</Breadcrumb.Page
                >
              </Breadcrumb.Item>
            </Breadcrumb.List>
          </Breadcrumb.Root>
        {/if}
      </div>
      <div class="flex min-w-0 items-center gap-1.5 @max-[48rem]/pane:gap-3">
        <div class="min-w-0 @min-[48rem]/pane:shrink-0 {menuOpen ? '' : '@max-[48rem]/pane:hidden'}">
          <SettingsUpdateButton />
        </div>
        {#if !menuOpen && hostFramedTab && !supportsProjectScope(session.settingsTab)}
          {@render hostFrame()}
        {/if}
        <button
          type="button"
          onclick={onClose}
          aria-label="Close settings"
          class={PAGE_SOFT_ICON_BTN}
        >
          <XIcon size={16} strokeWidth={1.5} />
        </button>
      </div>
    </header>

    <div
      bind:this={panel}
      class="flex-1 overflow-y-auto px-[clamp(2rem,3cqi,3rem)] @max-[30rem]/pane:px-5 group-has-data-settings-cover/settings-content:invisible [&_button]:font-normal {menuOpen ? 'hidden' : ''}"
      role="tabpanel"
      style="-webkit-overflow-scrolling:touch; overscroll-behavior-y:contain"
    >
      <div class="w-full pt-20 pb-12 @max-[48rem]/pane:pt-6">
        {#if !openHostLabel}
          <header class="mb-10 flex flex-col gap-1.5 @max-[48rem]/pane:mb-7">
            <h1
              class="text-[1.75rem] leading-tight font-medium tracking-[-0.015em] text-foreground"
            >
              {activeTabMeta.label}
            </h1>
            <p class="text-sm text-(--solus-text-secondary)">
              {activeTabMeta.description}
            </p>
          </header>
        {/if}
        <div class="flex flex-col gap-10">
          <SettingsSections
            {pageQuery}
            {selectedSettingsHost}
            {scopedSettingsHosts}
            {selectedSettingsApi}
            {scopeControl}
          />
        </div>
      </div>
    </div>
  </div>
</div>
