<script lang="ts">
  import { onMount } from "svelte";
  import { connectionsStore } from "../../../contexts";
  import { hostSettingsStore } from "../../../contexts/app/host-settings.store.svelte";
  import { Button } from "../../ui/button";
  import { Input } from "../../ui/input";
  import { publicAddressProblem } from "../lib/app-addresses";
  import { outsideApps } from "./outside-apps.svelte";

  interface Props {
    serverId: string;
    onDone: () => void;
  }

  let { serverId, onDone }: Props = $props();

  let fieldEl = $state<HTMLInputElement | null>(null);
  const config = $derived(hostSettingsStore.configFor(serverId));
  const saved = $derived(config?.publicAddress ?? "");
  const isSaving = $derived(hostSettingsStore.isSaving(serverId, "publicAddress"));
  const saveError = $derived(hostSettingsStore.errorFor(serverId, "publicAddress"));
  const localOrigin = $derived.by(() => {
    const localUrl = connectionsStore.appEndpointFor(serverId)?.localUrl;
    return localUrl && URL.canParse(localUrl) ? new URL(localUrl).origin : null;
  });
  const test = $derived(connectionsStore.appAddressTestsFor(serverId).custom);

  let draft = $state<string | null>(null);
  const value = $derived(draft ?? saved);
  const problem = $derived(draft === null ? null : publicAddressProblem(draft));
  const canSave = $derived(draft !== null && draft.trim() !== "" && draft.trim() !== saved && !problem);
  const isBusy = $derived(isSaving || test?.kind === "running");

  onMount(() => fieldEl?.focus());

  async function save() {
    if (!canSave || draft === null || !config || isBusy) return;
    if (await outsideApps.saveAndTestPublicAddress(serverId, draft)) onDone();
  }

  function cancel() {
    draft = null;
    onDone();
  }
</script>

<form
  class="flex flex-col gap-2"
  onsubmit={(event) => { event.preventDefault(); void save(); }}
  onkeydown={(event) => { if (event.key === "Escape") { event.preventDefault(); cancel(); } }}
>
  <label for="outside-apps-own-address-{serverId}" class="text-[0.8125rem] leading-4 font-medium text-(--solus-text-primary)">Your https address</label>
  <div class="flex min-w-0 flex-wrap items-center gap-2">
    <Input
      id="outside-apps-own-address-{serverId}"
      bind:ref={fieldEl}
      type="url"
      inputmode="url"
      autocomplete="off"
      spellcheck={false}
      placeholder="https://solus.example.com"
      dictation={false}
      {value}
      oninput={(event) => (draft = event.currentTarget.value)}
      aria-invalid={problem ? true : undefined}
      class="h-7 min-w-0 flex-1 basis-56 bg-(--solus-tx-card-bg) text-workspace-chrome"
    />
    <Button variant="ghost" size="sm" class="text-muted-foreground pointer-coarse:min-h-11" disabled={isBusy} onclick={cancel}>Cancel</Button>
    <Button type="submit" size="sm" class="pointer-coarse:min-h-11" disabled={!canSave || !config || isBusy}>
      {#if isSaving}Saving…{:else if test?.kind === "running"}Testing…{:else}Save and test{/if}
    </Button>
  </div>
  {#if problem}
    <p role="alert" class="text-chrome-dense text-(--solus-status-error)">{problem}</p>
  {:else if saveError}
    <p role="alert" class="text-chrome-dense text-(--solus-status-error)">{saveError}</p>
  {/if}
  <p class="text-chrome-dense text-(--solus-text-tertiary)">
    Point it at {localOrigin ?? "this host's port"} and pass the Host header, or forward it as X-Forwarded-Host.
  </p>
</form>
