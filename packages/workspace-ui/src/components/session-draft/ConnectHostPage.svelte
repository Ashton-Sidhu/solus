<script lang="ts">
  import { hostDisplay } from "../../contexts/hosts/host-display.svelte";
  import {
    ChevronRight as ChevronIcon,
    Laptop as LocalHostIcon,
    Link as PairIcon,
    LoaderCircle as SpinnerIcon,
    PencilLine as DraftIcon,
    Plus as PlusIcon,
    RefreshCw as ScanIcon,
    RotateCw as RetryIcon,
    Wifi as NearbyIcon,
  } from "@lucide/svelte";
  import { onMount } from "svelte";
  import { runtime, serversStore } from "../../contexts";
  import { localHostStore } from "../../contexts/connections/local-host.store.svelte";
  import { cn } from "../../lib/utils";
  import { isStackedPane } from "../../lib/pane-width";
  import { Button } from "../ui/button";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import WorkspaceMark from "../ui/WorkspaceMark.svelte";
  import { isCloudHost } from "../servers/lib/managed-host";
  import { hostOnboardingStore } from "../servers/host-onboarding.store.svelte";
  import { cloudOnboardingStore as cloud } from "../onboarding/cloud-onboarding.store.svelte";
  import {
    connectHostHeadline,
    connectHostRow,
    isSettingUpWorkspace,
    type ConnectHostRow,
    type GatedHost,
  } from "./lib/host-gate";
  import { HOST_READINESS_ACTION_LABELS, isWaitingForHost } from "@solus/client-core/host-readiness";

  interface Props {
    hosts: readonly GatedHost[];
    draftText: string;
    surfaceVisible: boolean;
    compact: boolean;
    now: number;
  }

  let { hosts, draftText, surfaceVisible, compact, now }: Props = $props();

  let paneWidth = $state(0);
  const isSmall = $derived(compact || isStackedPane(paneWidth));
  let optionList = $state<HTMLElement | null>(null);

  let connectingHostId = $state<string | null>(null);
  let failedHostId = $state<string | null>(null);
  const connectingHost = $derived(hosts.find((host) => host.id === connectingHostId) ?? null);
  const visibleHosts = $derived(hostDisplay.rows(hosts, (host) => host.id));
  const rows = $derived(visibleHosts.map((host) => connectHostRow(host, now)));
  const nearby = $derived(serversStore.nearbyHosts);
  const headline = $derived(connectHostHeadline(hosts, connectingHost?.label ?? null));
  const isSettingUp = $derived(isSettingUpWorkspace(hosts));

  onMount(() => {
    void serversStore.refreshDirectory();
    return serversStore.showNearby();
  });

  $effect(() => {
    if (!surfaceVisible || !optionList || runtime.shouldSuppressFocus) return;
    const frame = requestAnimationFrame(() =>
      optionList?.querySelector<HTMLElement>("[data-connect-option]")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  });

  async function connect(hostId: string, attempt: () => Promise<boolean>) {
    connectingHostId = hostId;
    failedHostId = null;
    const hasAnswered = await attempt();
    if (hasAnswered || connectingHostId !== hostId) return;
    connectingHostId = null;
    failedHostId = hostId;
  }

  function runRow(row: ConnectHostRow) {
    if (row.action === "retry") void connect(row.hostId, () => serversStore.connectNow(row.hostId));
    else if (row.action === "start") void connect(row.hostId, () => serversStore.startManagedHost(row.hostId));
    else if (row.action === "pair-again") {
      const url = hosts.find((host) => host.id === row.hostId)?.url ?? "";
      void connect(row.hostId, () => serversStore.pairAgain(row.hostId, url));
    }
  }

  function moveFocus(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const options = [...(optionList?.querySelectorAll<HTMLElement>("[data-connect-option]") ?? [])];
    const index = options.findIndex((element) => element === document.activeElement);
    const next = options[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
</script>

{#snippet tile(Icon: typeof PairIcon | null, host: GatedHost | null)}
  <span class="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--solus-surface-hover) text-(--solus-text-tertiary)">
    {#if host ? isCloudHost(host.uplink) : !Icon}
      <WorkspaceMark class="size-[1.125rem]" />
    {:else if host}
      <HostOperatingSystemIcon os={host.os} size={15} />
    {:else if Icon}
      <Icon size={15} />
    {/if}
  </span>
{/snippet}

{#snippet option(
  Icon: typeof PairIcon | null,
  host: GatedHost | null,
  label: string,
  detail: string,
  actionLabel: string | null,
  onSelect: (() => void) | null,
  isConnecting = false,
)}
  {@const body = `${label}. ${detail}`}
  <button
    type="button"
    disabled={!onSelect}
    data-connect-option={onSelect ? "" : undefined}
    aria-label={onSelect && actionLabel ? `${actionLabel} ${label}` : body}
    onclick={() => onSelect?.()}
    class={cn(
      "flex w-full items-center gap-3.5 overflow-hidden rounded-2xl bg-(--solus-input-pill-bg) px-4 py-3.5 text-left",
      "shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border),0_12px_28px_-20px_rgb(0_0_0/35%)] dark:shadow-[shadow:0_0_0_0.03125rem_var(--solus-container-border)]",
      onSelect &&
        "cursor-pointer transition-[box-shadow,scale] duration-[var(--duration-quick)] ease-(--ease-premium) focus-visible:outline-none focus-visible:shadow-[shadow:0_0_0_0.0625rem_color-mix(in_oklch,var(--solus-accent)_34%,transparent),0_0_0_0.25rem_color-mix(in_oklch,var(--solus-accent)_9%,transparent)] active:scale-[0.99] [@media(hover:hover)]:hover:shadow-[shadow:0_0_0_0.0625rem_var(--solus-container-border),0_12px_28px_-18px_rgb(0_0_0/40%)]",
    )}
  >
    {@render tile(Icon, host)}
    <span class="min-w-0 flex-1">
      <span class="block truncate text-workspace-chrome font-medium text-(--solus-text-primary)">{label}</span>
      <span class="mt-0.5 block truncate text-chrome-dense text-(--solus-text-tertiary)">{detail}</span>
    </span>
    {#if isConnecting}
      <SpinnerIcon size={14} class="shrink-0 animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none" aria-hidden="true" />
    {:else if actionLabel}
      <span class="flex shrink-0 items-center gap-1 rounded-full bg-(--solus-accent-soft) px-2.5 py-0.5 text-xs text-(--solus-accent)">
        {#if actionLabel === HOST_READINESS_ACTION_LABELS.retry}<RetryIcon size={11} />{/if}{actionLabel}
      </span>
    {:else if onSelect}
      <ChevronIcon size={14} class="shrink-0 text-(--solus-text-tertiary)" />
    {/if}
  </button>
{/snippet}

<div
  bind:clientWidth={paneWidth}
  class={cn(
    "flex h-full min-h-0 w-full flex-col items-center overflow-y-auto",
    isSmall ? "justify-start px-[1.125rem] pt-8 pb-6" : "justify-center px-6 py-10",
  )}
>
  <div data-connect-host class="flex w-full max-w-[32rem] flex-col">
    <h1
      class={cn(
        "text-center text-pretty text-(--solus-text-primary)",
        isSmall ? "text-2xl leading-[1.3] font-medium tracking-[-0.018em]" : "text-3xl leading-[1.25] font-normal tracking-tight",
      )}
    >
      {headline}
    </h1>
    <p class="mt-2 mb-6 text-center text-workspace-chrome text-pretty text-(--solus-text-tertiary)">
      {#if isSettingUp}
        Solus opens the composer when it is ready. This takes a moment.
      {:else if connectingHost}
        Solus opens the composer when {connectingHost.label} answers.
      {:else if hosts.length === 0}
        A host is a machine that has your code. Solus runs agents there.
      {:else}
        Agents run on your machines. Connect one to start.
      {/if}
    </p>

    {#if isSettingUp}
      <div class="flex justify-center" role="status" aria-label="Setting up your workspace">
        <SpinnerIcon size={18} class="animate-spin text-(--solus-text-tertiary) motion-reduce:animate-none" aria-hidden="true" />
      </div>
    {:else if connectingHost}
      <div class="mb-4">
        {@render option(null, connectingHost, connectingHost.label, "Connecting…", null, null, true)}
      </div>
      <div class="flex justify-center">
        <Button
          variant="ghost"
          size="sm"
          class="text-(--solus-text-tertiary) hover:text-(--solus-text-primary)"
          onclick={() => (connectingHostId = null)}
        >
          Choose another host
        </Button>
      </div>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div bind:this={optionList} class="flex flex-col gap-2" onkeydown={moveFocus}>
        {#each rows as row, index (row.hostId)}
          {@const host = visibleHosts[index]}
          {@render option(
            null,
            host,
            row.label,
            failedHostId === row.hostId && row.action === "retry" ? "Did not answer · try again" : row.detail,
            row.action && HOST_READINESS_ACTION_LABELS[row.action],
            row.action ? () => runRow(row) : null,
            isWaitingForHost(host.readiness),
          )}
        {/each}
        {#each nearby as nearbyHost (nearbyHost.server.hostId)}
          {@render option(
            NearbyIcon,
            null,
            nearbyHost.server.name,
            "Found on this network",
            "Connect",
            () => hostOnboardingStore.openForDiscovered(nearbyHost.server),
          )}
        {/each}
        {#if localHostStore.isOff}
          {@render option(
            LocalHostIcon,
            null,
            "This computer",
            "The local host is off. Turn it on to run agents here. Solus restarts.",
            "Turn on",
            localHostStore.isSwitching ? null : () => void localHostStore.setEnabled(true),
          )}
        {/if}
        {#if hosts.length === 0}
          {@render option(
            PairIcon,
            null,
            "Pair another machine",
            "Install Solus there, then enter its address or pairing code.",
            null,
            () => serversStore.openAddServer(),
          )}
          {#if cloud.isCloud}
            {@render option(
              null,
              null,
              "Solus Cloud host",
              "A machine Solus runs for your organization.",
              null,
              () => cloud.reopenAt("machine"),
            )}
          {/if}
        {/if}
      </div>

      <div class="mt-4 flex justify-center gap-1">
        {#if hosts.length > 0}
          <Button
            variant="ghost"
            size="sm"
            class="text-(--solus-text-tertiary) hover:text-(--solus-text-primary)"
            onclick={() => serversStore.openAddServer()}
          >
            <PlusIcon size={13} />
            Add host
          </Button>
        {/if}
        {#if hosts.length > 0 || !localHostStore.isOff}
          <Button
            variant="ghost"
            size="sm"
            class="text-(--solus-text-tertiary) hover:text-(--solus-text-primary)"
            disabled={serversStore.discoveryBusy}
            onclick={() => void serversStore.scanForServers()}
          >
            <ScanIcon size={13} />
            {serversStore.discoveryBusy ? "Scanning…" : "Scan network"}
          </Button>
        {/if}
      </div>
    {/if}

    {#if draftText}
      <p class="mt-4 flex min-w-0 items-center justify-center gap-2 text-chrome-dense text-(--solus-text-tertiary)">
        <DraftIcon size={12} class="shrink-0" />
        <span class="shrink-0">Draft kept:</span>
        <span class="min-w-0 truncate text-(--solus-text-secondary)">“{draftText}”</span>
      </p>
    {/if}
  </div>
</div>
