<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronDown as ChevronIcon } from "@lucide/svelte";
  import { HOST_READINESS_ACTION_LABELS, hostReadinessCopy, isWaitingForHost } from "@solus/client-core/host-readiness";
  import type { SessionCloudReadView } from "@solus/client-core/session-cloud-read";
  import { awayHostCloudText, type AwayHostCloudRow } from "@solus/client-core/session-cloud-read-text";
  import { accountStore, getWorkspaceContext } from "../../contexts";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { connectionsNav } from "../connections/connections-nav.svelte";
  import HostOperatingSystemIcon from "../servers/HostOperatingSystemIcon.svelte";
  import { Button } from "../ui/button";
  import { runHostReadinessAction } from "./lib/host-readiness-action";

  interface Props {
    tabId: string;
    serverId: string;
    view: SessionCloudReadView;
  }

  let { tabId, serverId, view }: Props = $props();

  const workspace = getWorkspaceContext();
  const host = $derived(serversStore.hostFor(serverId));
  const label = $derived(host?.label ?? "This host");
  const os = $derived(host && "os" in host ? host.os : undefined);
  const readiness = $derived(serversStore.readinessFor(serverId));
  const isWaiting = $derived(isWaitingForHost(readiness.readiness));

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });
  const hostCopy = $derived(hostReadinessCopy(readiness, label, now));
  const text = $derived(awayHostCloudText(view, label));
  const failureCode = $derived(view.kind === "error" ? (view.failure.code ?? view.failure.cause) : null);

  let detailsOpen = $state(false);

  function toggleDetails() {
    detailsOpen = !detailsOpen;
    if (detailsOpen) serversStore.checkConnection(serverId);
  }

  function actOnHost() {
    if (!hostCopy.action) return;
    runHostReadinessAction(serverId, hostCopy.action);
    if (hostCopy.action === "retry" && detailsOpen) serversStore.checkConnection(serverId);
  }

  function actOnCloud(action: NonNullable<AwayHostCloudRow["action"]>) {
    if (action === "sign-in") void accountStore.signIn();
    else void workspace.cloudTranscripts.reload(tabId);
  }

  function openHostSettings() {
    workspace.showSettings("api-access", "click");
    connectionsNav.open(serverId);
  }
</script>

{#snippet row(icon: Snippet, name: string, state: string, action: Snippet | null)}
  <div
    class="flex min-w-0 items-center gap-3.5 rounded-2xl bg-(--solus-input-pill-bg) px-4 py-3.5 shadow-[shadow:0_1px_2px_color-mix(in_oklch,var(--foreground)_6%,transparent),0_8px_24px_-6px_color-mix(in_oklch,var(--foreground)_12%,transparent)]"
  >
    <span class="grid size-8 shrink-0 place-items-center rounded-[9px] bg-(--wash-1)" aria-hidden="true">{@render icon()}</span>
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <p class="m-0 truncate text-workspace-chrome font-medium text-(--solus-text-primary)">{name}</p>
      <p class="m-0 text-chrome-dense text-pretty text-(--solus-text-secondary)">{state}</p>
    </div>
    {#if action}{@render action()}{/if}
  </div>
{/snippet}

{#snippet hostIcon()}<HostOperatingSystemIcon {os} size={18} class="text-(--solus-text-secondary)" />{/snippet}

{#snippet solusIcon()}
  <svg viewBox="0 0 18 18" class="size-4.5">
    <circle cx="9" cy="9" r="4.8" class="fill-[#b45a3c]" />
    <g fill="none" stroke-width="1.7" stroke-linecap="round" class="stroke-[#d97757]">
      <path d="M9,1 A8,8 0 0 1 17,9" />
      <path d="M15.72,14.44 A8,8 0 0 1 6.44,16.68" />
      <path d="M2.28,14.44 A8,8 0 0 1 1,6.44" />
    </g>
  </svg>
{/snippet}

{#snippet hostAction()}
  {#if hostCopy.action && !isWaiting}
    <Button size="sm" variant={text.primary === "host" ? "default" : "secondary"} class="shrink-0" onclick={actOnHost}>
      {HOST_READINESS_ACTION_LABELS[hostCopy.action]}
    </Button>
  {/if}
{/snippet}

{#snippet cloudAction()}
  {#if text.cloud?.action}
    {@const action = text.cloud.action}
    <Button size="sm" variant={text.primary === "cloud" ? "default" : "secondary"} class="shrink-0" onclick={() => actOnCloud(action)}>
      {action === "sign-in" ? "Sign in" : action === "show-newer" ? "Show newer turns" : "Retry"}
    </Button>
  {/if}
{/snippet}

<div class="flex h-full items-center justify-center overflow-y-auto px-4 py-8" data-testid="away-host-card">
  <div class="flex w-full max-w-155 flex-col gap-5" role="status" aria-live="polite">
    <div class="flex flex-col items-center gap-2.5 text-center">
      <span class="grid size-12 place-items-center rounded-[14px] bg-(--wash-1)" aria-hidden="true">
        <HostOperatingSystemIcon {os} size={26} class="text-(--solus-text-secondary)" />
      </span>
      <h2 class="m-0 text-lg font-medium tracking-tight text-balance text-(--solus-text-primary)">
        {isWaiting ? `Trying ${label} again…` : hostCopy.headline}
      </h2>
      <p class="m-0 max-w-[64ch] text-workspace-chrome text-pretty text-(--solus-text-secondary)">{text.summary}</p>
    </div>

    <div class="flex flex-col gap-2.5">
      {@render row(hostIcon, label, hostCopy.detail ? `${hostCopy.label} · ${hostCopy.detail}` : hostCopy.label, hostAction)}
      {#if text.cloud}
        {@render row(solusIcon, "Solus Cloud", text.cloud.state, cloudAction)}
      {/if}
    </div>

    <div class="flex flex-col items-center">
      <Button
        variant="ghost"
        size="sm"
        class="text-(--solus-text-secondary)"
        aria-expanded={detailsOpen}
        aria-controls="host-details-{serverId}"
        onclick={toggleDetails}
      >
        Details
        <ChevronIcon class="transition-transform duration-150 motion-reduce:transition-none {detailsOpen ? 'rotate-180' : ''}" />
      </Button>
      {#if detailsOpen}
        {#if failureCode}
          <p class="mt-3 w-full rounded-lg bg-(--wash-1) px-3 py-2 font-mono text-chrome-dense text-(--solus-text-secondary) select-text">
            Solus Cloud: {failureCode}
          </p>
        {/if}
        {#await import("./HostUnavailableDetails.svelte") then { default: HostUnavailableDetails }}
          <HostUnavailableDetails {serverId} {now} onOpenHostSettings={openHostSettings} />
        {:catch}
          <p class="mt-4 text-chrome-dense text-(--solus-text-secondary)">Solus could not load the details. Reload and try again.</p>
        {/await}
      {/if}
    </div>
  </div>
</div>
