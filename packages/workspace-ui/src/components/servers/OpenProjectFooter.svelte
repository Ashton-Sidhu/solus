<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronDown as CaretDownIcon, Folder as FolderIcon } from "@lucide/svelte";
  import { formatComboText } from "../../lib/keybindings/match";
  import { abbreviateHome } from "../../lib/paths";
  import { Button } from "../ui/button";
  import * as DropdownMenu from "../ui/dropdown-menu";
  import { MiddleTruncate } from "../ui/middle-truncate";
  import DevicePrompt from "./DevicePrompt.svelte";
  import HostReadinessNotes from "./HostReadinessNotes.svelte";
  import type { OpenProjectStore } from "./open-project.store.svelte";

  interface Props {
    store: OpenProjectStore;
    onSubmit: () => void;
    layerEl: HTMLElement | null;
    protocolMenuOpen?: boolean;
    localIdentity?: { name: string; email: string } | null;
    leading?: Snippet;
    onBack?: () => void;
    backLabel?: string;
  }

  let {
    store,
    onSubmit,
    layerEl,
    protocolMenuOpen = $bindable(false),
    localIdentity = null,
    leading,
    onBack,
    backLabel = "Back",
  }: Props = $props();

  const folderKey = formatComboText({ alt: true, code: "KeyF" });
  const failure = $derived(store.cloneFailure);
  const destination = $derived(store.destinationPreview);
  const heldFolder = $derived(store.selectedRepository?.folderPath ?? null);
  const protocolProblem = $derived.by(() => {
    if (!store.clonesSelection || store.protocol !== "ssh") return null;
    if (store.sshKeyMissing) return `There is no SSH key on ${store.hostName}. Use HTTPS.`;
    return store.sshAccess && !store.sshAccess.ok ? store.sshAccess.message : null;
  });
</script>

<div class="shrink-0 border-t border-border">
  {#if store.clonesSelection}
    {#if failure}
      <div class="px-5 pt-3 text-xs" role="alert">
        <p class="m-0 text-pretty font-medium text-(--solus-status-error)">{failure.title}</p>
        <p class="m-0 mt-0.5 max-h-24 overflow-y-auto whitespace-pre-line text-pretty text-muted-foreground">{failure.detail}</p>
      </div>
      {#if store.setup?.deviceCode}
        <div class="flex flex-col items-center px-5 pt-3">
          <DevicePrompt
            url={store.setup.deviceCode.verificationUri}
            code={store.setup.deviceCode.userCode}
            why="Confirm this code on GitHub, then come back."
            oncancel={() => void store.setup?.cancelGithubConnect()}
          />
        </div>
      {/if}
    {:else if protocolProblem}
      <p class="m-0 px-5 pt-3 text-pretty text-xs text-(--solus-status-error)" role="alert">{protocolProblem}</p>
    {/if}
    <div class="px-3 pt-1 empty:hidden">
      <HostReadinessNotes {store} {localIdentity} />
    </div>
  {/if}

  <footer class="flex min-h-14 flex-wrap items-center gap-2 py-2 pl-5 pr-3 text-[0.8125rem]">
    <div class="flex min-w-0 flex-1 basis-56 items-center gap-2">
      {#if store.clonesSelection}
        <span class="shrink-0 text-muted-foreground">Clone to</span>
        <button
          type="button"
          class="flex h-7 min-w-0 items-center gap-1.5 overflow-hidden rounded-md bg-[var(--wash-2)] px-2 outline-none hover:bg-[var(--wash-3)] focus-visible:ring-2 focus-visible:ring-(--solus-accent) pointer-coarse:h-11"
          title="{destination} ({folderKey} to change)"
          aria-label="Change the clone folder, now {destination}"
          onclick={() => store.browseCloneParent()}
        >
          <FolderIcon size={14} class="shrink-0 text-muted-foreground" />
          <MiddleTruncate value={abbreviateHome(destination ?? "")} showTitle={false} class="min-w-0" />
          <CaretDownIcon size={12} class="shrink-0 text-muted-foreground" />
        </button>
        <span class="shrink-0 text-muted-foreground">with</span>
        <DropdownMenu.Root bind:open={protocolMenuOpen}>
          <DropdownMenu.Trigger
            class="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-[var(--wash-2)] px-2 outline-none hover:bg-[var(--wash-3)] focus-visible:ring-2 focus-visible:ring-(--solus-accent) pointer-coarse:h-11"
            aria-label="Connect with {store.protocol.toUpperCase()}"
          >
            {store.protocol.toUpperCase()}
            <CaretDownIcon size={12} class="shrink-0 text-muted-foreground" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content portalProps={{ to: layerEl ?? undefined }} side="top" align="start" sideOffset={6} class="w-44">
            <DropdownMenu.Item data-menu-current={store.protocol === "https" ? "" : undefined} onSelect={() => store.chooseProtocol("https")}>HTTPS</DropdownMenu.Item>
            <DropdownMenu.Item data-menu-current={store.protocol === "ssh" ? "" : undefined} onSelect={() => store.chooseProtocol("ssh")}>SSH</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {:else if heldFolder}
        <span class="min-w-0 truncate text-muted-foreground" title={heldFolder}>Uses {abbreviateHome(heldFolder)}. Nothing is cloned.</span>
      {:else if leading}
        {@render leading()}
      {/if}
    </div>

    <div class="ml-auto flex shrink-0 items-center gap-2">
      {#if failure?.kind === "occupied"}
        <Button variant="outline" class="text-[0.8125rem] pointer-coarse:h-11" disabled={store.adoptingProject} onclick={() => void store.adoptOccupiedDestination()}>
          {store.adoptingProject ? "Checking…" : "Use this folder"}
        </Button>
      {:else if failure?.kind === "auth"}
        <Button variant="outline" class="text-[0.8125rem] pointer-coarse:h-11" disabled={store.setup?.runningStep === "github"} onclick={() => void store.connectGithub()}>
          {store.setup?.runningStep === "github" ? "Waiting for GitHub…" : "Connect GitHub"}
        </Button>
      {:else if failure && store.partialPath}
        <Button variant="ghost" class="text-[0.8125rem] text-muted-foreground pointer-coarse:h-11" onclick={() => void store.clone({ clean: true })}>
          Remove partial &amp; retry
        </Button>
      {/if}
      {#if onBack}
        <Button variant="ghost" class="text-[0.8125rem] pointer-coarse:h-11" onclick={onBack}>{backLabel}</Button>
      {/if}
      <Button class="max-w-64 px-3.5 text-[0.8125rem] pointer-coarse:h-11" disabled={!store.canSubmit} onclick={onSubmit}>
        <span class="truncate">{store.submitLabel}</span>
      </Button>
    </div>
  </footer>
</div>
