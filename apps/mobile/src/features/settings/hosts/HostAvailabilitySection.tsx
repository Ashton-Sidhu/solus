import { useCallback, useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { hostAvailabilityOf, isWaitingForSignIn, type HostAvailability } from "@solus/client-core/host-availability";
import { useListened } from "@solus-mobile/app/app-context";
import { hasPairing } from "@solus-mobile/features/settings/host-access";
import { AppText } from "../../../components/ui/AppText";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { SettingsSection } from "../components/SettingsSection";
import { HostAddressSharingRow } from "./HostAddressSharingRow";
import { solus } from "../../../runtime";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";

export function HostAvailabilitySection({ hostId, isConnected }: { hostId: string; isConnected: boolean }) {
  const connection = useHostConnection(solus.connections, isConnected ? hostId : null);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!connection) return () => {};
      const stop = connection.facts.subscribe((key) => {
        if (key === "account" || key === "serverInfo") notify();
      });
      connection.facts.ensure("account");
      return stop;
    },
    [connection],
  );
  const account = useSyncExternalStore(subscribe, () => connection?.facts.get("account"));
  const info = useSyncExternalStore(subscribe, () => connection?.facts.value("serverInfo"));
  const isSignedIn = useListened(solus.account.changes, () => solus.account.isSignedIn);
  const [busy, setBusy] = useState<HostAvailability | null>(null);
  if (!connection || !account || !info || !hasPairing(info) || !solus.connections.may(hostId, "host.admin"))
    return null;
  const availability = account.state === "ready" ? hostAvailabilityOf(account.value, info.remoteAccess) : null;
  const change = async (next: HostAvailability) => {
    if (next === availability || busy) return;
    setBusy(next);
    try {
      if (next === "connected") {
        const host = solus.registry.host(hostId);
        const accessToken = host ? await solus.account.hostAccessToken(host) : null;
        if (!accessToken) throw new Error("Solus Cloud did not give a sign-in for this host.");
        connection.facts.set("account", await connection.api.hostAccountConnect({ accessToken }));
      } else {
        connection.facts.set("account", await connection.api.hostAccountDisconnect());
      }
    } catch (error) {
      Alert.alert(
        next === "connected" ? "Could not connect the host" : "Could not disconnect the host",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      setBusy(null);
    }
  };
  const isDisabled = availability === null || busy !== null;
  return (
    <SettingsSection title="Availability" footer="To set Local only, use the desktop on this host.">
      {account.state !== "ready" ? (
        <AppText className="px-4 py-3 text-foreground-muted">
          {account.state === "error" ? account.message : "Checking…"}
        </AppText>
      ) : null}
      <ListChoiceRow
        label="Local only"
        description="Only the desktop on this host uses it."
        selected={availability === "local-only"}
        disabled
        onPress={() => {}}
      />
      <ListChoiceRow
        label={busy === "reachable" ? "Disconnecting…" : "Reachable from my devices"}
        description="Your paired devices use it. No session data goes to Solus Cloud."
        separated
        selected={availability === "reachable"}
        disabled={isDisabled || availability === "local-only"}
        onPress={() => void change("reachable")}
      />
      <ListChoiceRow
        label={busy === "connected" ? "Connecting…" : "Connected to my account"}
        description={
          !isSignedIn
            ? "Sign in to connect"
            : account.state === "ready" && isWaitingForSignIn(account.value)
              ? "Connected · waiting for your sign-in"
              : "Sessions sync to Solus Cloud."
        }
        separated
        selected={availability === "connected"}
        disabled={isDisabled || (!isSignedIn && availability !== "connected")}
        onPress={() => void change("connected")}
      />
      <HostAddressSharingRow hostId={hostId} availability={availability} />
    </SettingsSection>
  );
}
