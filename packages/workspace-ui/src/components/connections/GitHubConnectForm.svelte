<script lang="ts">
  /**
   * The GitHub device-code sign-in, sized for the connect card.
   *
   * `GitHubConnect.svelte` is the Settings surface for the same flow: it also
   * owns scope repair, the account row, and disconnect. This is the interrupt
   * form — one button, then the code to type — and nothing else.
   */
  import { onMount } from "svelte";
  import { localApi } from "@solus/client-core/local-api";
  import {
    ExternalLink as ArrowSquareOutIcon,
    LoaderCircle as SpinnerGapIcon,
  } from "@lucide/svelte";
  import { connectionsStore, getWorkspaceContext } from "../../contexts";
  import { toasts } from "../../lib/toasts";
  import { Button } from "../ui/button";
  import DeviceCode from "../device-code/DeviceCode.svelte";

  interface Props {
    serverId: string;
    /** Fires when a sign-in from this form finishes. It also serves a
     *  connected account that signs in again for a new scope. */
    onconnected?: () => void;
  }

  let { serverId, onconnected }: Props = $props();

  const session = getWorkspaceContext();
  const connections = connectionsStore;

  const prompt = $derived(connections.providerPrompt);

  // The device code arrives mid-`connectProvider` as a broadcast, so it can be
  // shown while the connect promise keeps polling.
  onMount(() => connections.listenForProviderDeviceCodes());

  async function connect() {
    try {
      if (await connections.connectProvider(serverId, session.ctx)) onconnected?.();
    } catch (error) {
      toasts.error("Couldn't connect to GitHub", {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }
</script>

<div class="flex flex-col gap-2.5">
  {#if prompt}
    <DeviceCode code={prompt.userCode} />
    <Button
      variant="outline"
      size="sm"
      class="self-start"
      onclick={() => void localApi.openExternal(prompt.verificationUri)}
    >
      Enter it on GitHub
      <ArrowSquareOutIcon size={11} />
    </Button>
    <p class="text-xs text-muted-foreground">
      Waiting for you to finish in the browser…
    </p>
  {:else}
    <Button
      class="self-start"
      disabled={connections.providerConnecting}
      onclick={() => void connect()}
    >
      {#if connections.providerConnecting}
        <SpinnerGapIcon size={14} class="animate-spin" />
        Starting sign-in…
      {:else}
        Sign in with GitHub
      {/if}
    </Button>
  {/if}
</div>
