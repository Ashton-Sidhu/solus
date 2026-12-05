<script lang="ts">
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
    onconnected?: () => void;
  }

  let { serverId, onconnected }: Props = $props();

  const session = getWorkspaceContext();
  const connections = connectionsStore;

  const prompt = $derived(connections.providerPrompt);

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
