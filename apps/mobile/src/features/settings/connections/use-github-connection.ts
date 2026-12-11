import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { DeviceCodePrompt } from "@solus/contracts/types";
import { useListened } from "@solus-mobile/app/app-context";
import { solus as app } from "../../../runtime";
import { projectContext } from "@solus-mobile/features/conversation/lib/ipc-context";
import { providerAccountStatus, type AccountConnectionStatus } from "./account-connections";

export type GithubConnectionView =
  | { kind: "loading" }
  | { kind: "connected"; login: string | null }
  | { kind: "disconnected" }
  | { kind: "connecting"; prompt: DeviceCodePrompt | null }
  | { kind: "error"; message: string }
  | { kind: "account"; url: string; status: AccountConnectionStatus | null };

export function useGithubConnection(hostId: string) {
  const readiness = useListened(
    app.connections.changes,
    () => app.connections.state(hostId)?.readiness,
  );
  const [view, setView] = useState<GithubConnectionView>({ kind: "loading" });
  const accountScope = useListened(app.account.changes, app.sessionCache.scope);
  const connecting = useRef(false);
  const context = () => projectContext("", app.account.organizationId);

  const reads = useRef(0);

  const refresh = useCallback(() => {
    const connection = app.connections.connection(hostId);
    if (connecting.current) return;
    if (!connection || connection.state.readiness !== "ready") {
      reads.current++;
      setView({ kind: "error", message: "Reconnect to this environment." });
      return;
    }
    const read = ++reads.current;
    const land = (next: GithubConnectionView) => {
      if (read === reads.current && !connecting.current) setView(next);
    };
    const fail = (cause: unknown) =>
      land({ kind: "error", message: cause instanceof Error ? cause.message : String(cause) });
    const readHost = () =>
      connection.api
        .providerStatus(projectContext("", app.account.organizationId))
        .then(
          (status) =>
            land(
              status.connected
                ? { kind: "connected", login: status.login ?? null }
                : { kind: "disconnected" },
            ),
          fail,
        );
    connection.api
      .connectionsGetServerInfo()
      .then(
        async ({ accountConnectionsUrl: url }) => {
          if (!url) return readHost();
          if (!app.account.isSignedIn) return land({ kind: "account", url, status: null });
          if (read === reads.current)
            setView((current) =>
              current.kind === "account" && current.status?.kind !== "failed"
                ? current
                : { kind: "account", url, status: { kind: "loading" } },
            );
          land({
            kind: "account",
            url,
            status: providerAccountStatus(
              await app.account.agentProfileRequests().accountVault(),
              "github",
            ),
          });
        },
        () => readHost(),
      )
      .catch(fail);
  }, [accountScope, hostId, readiness]);

  useEffect(() => {
    if (readiness === "ready") refresh();
  }, [readiness, refresh]);

  useFocusEffect(refresh);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const connect = async () => {
    const connection = app.connections.connection(hostId);
    if (!connection) return;
    connecting.current = true;
    setView({ kind: "connecting", prompt: null });
    const stop = connection.events.subscribe("provider.deviceCodeReceived", (prompt) => {
      setView({ kind: "connecting", prompt });
      void app.platform.openBrowser(prompt.verificationUri);
    });
    await (async () => {
      const status = await connection.api.providerConnect(context());
      setView(
        status.connected
          ? { kind: "connected", login: status.login ?? null }
          : { kind: "disconnected" },
      );
    })()
      .catch((cause) => {
        const message = cause instanceof Error ? cause.message : String(cause);
        setView(/cancel/i.test(message) ? { kind: "disconnected" } : { kind: "error", message });
      })
      .finally(() => {
        stop();
        connecting.current = false;
      });
  };

  const cancel = () => {
    void app.connections
      .connection(hostId)
      ?.api.providerCancelConnect(context())
      .catch((error) => setView({ kind: "error", message: String(error) }));
  };

  const disconnect = async () => {
    const connection = app.connections.connection(hostId);
    if (!connection) return;
    await connection.api.providerDisconnect(context());
    setView({ kind: "disconnected" });
  };

  return { view, refresh, connect, cancel, disconnect };
}
