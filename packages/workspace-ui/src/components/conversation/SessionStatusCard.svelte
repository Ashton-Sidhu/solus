<script lang="ts">
  import type { Session } from "@solus/contracts/types";
  import { getWorkspaceContext } from "../../contexts";
  import StatusCard from "./StatusCard.svelte";
  import { seatProviderOf, seatsStore } from "../../contexts/seats/seats.store.svelte";
  import { runHost } from "../../contexts/workspace/run-location";
  import { serverConnections } from "@solus/client-core/server-connections";
  import { SESSION_DIVERGED } from "@solus/contracts/session-repositories";
  import { sessionCloudStateText } from "@solus/client-core/session-cloud-state";
  import { serversStore } from "../../contexts/connections/servers.store.svelte";
  import { sessionListStore } from "../../contexts/workspace/session-list.store.svelte";
  import { requestInputFocus } from "../../lib/inputFocus";
  import PushRefusedCard from "./PushRefusedCard.svelte";

  interface Props {
    sess: Session;
    tabId: string;
    onCancel: () => void;
  }

  let { sess, tabId, onCancel }: Props = $props();
  const session = getWorkspaceContext();
  const seatProvider = $derived(seatProviderOf(sess.run.provider));
  const cloudState = $derived(
    sessionListStore.cloudStateFor(sess.id, serverConnections.resolveId(runHost(sess.run)), sess.statusCard?.promptRefusalCode === SESSION_DIVERGED),
  );
  const refusal = $derived(cloudState?.kind === "push-refused" ? cloudState : null);

  function connectSeat() {
    if (seatProvider) seatsStore.noteRefusal(runHost(sess.run), sess.id, seatProvider);
  }
</script>

{#if refusal}
  <PushRefusedCard
    text={sessionCloudStateText(refusal, (serverId) => (serverId ? serversStore.hostFor(serverId)?.label : null) ?? "another machine")}
    onFork={() => void session.opening.forkTab(tabId)}
    onUseNewerCopy={() => {
      void session.runHosts.useNewerCopy(tabId);
      requestInputFocus({ tabId });
    }}
  />
{:else if sess.statusCard && sess.statusCard.status !== "done"}
  <StatusCard
    card={sess.statusCard}
    onRetry={() => session.controls.recoverWorktreeSetup(tabId, false)}
    onRetrySync={() => session.controls.retrySyncSetup(tabId)}
    onWorkLocally={() => session.controls.recoverWorktreeSetup(tabId, true)}
    {onCancel}
    onConnectSeat={connectSeat}
    connectSeatLabel={seatProvider === "codex" ? "Connect Codex" : "Connect Claude"}
  />
{/if}
