import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import type { HostApi } from "@solus/client-core/host-api";
import type { HostEventName } from "@solus/contracts/host-events";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { HostQuery } from "@solus-mobile/lib/host-query";
import { settle } from "@solus-mobile/lib/settle";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { solus } from "../../runtime";

type Read<T> = (api: HostApi) => Promise<T>;

export function useHostRead<I, T>(query: HostQuery<I, T>, hostId: string, input: I, enabled = true) {
  const focused = useIsFocused();
  const view = useHostQuery(query, enabled && focused ? query.key(hostId, input) : null);
  const api = useListened(solus.connections.changes, () => {
    const connection = solus.connections.existing(hostId);
    return connection?.state.readiness === "ready" ? connection.api : undefined;
  });
  return {
    api,
    data: view.data ?? undefined,
    error: api ? view.error?.message : "Reconnect to this host.",
    isRefreshing: view.isRefreshing,
    refresh: view.refresh,
  };
}

type SettingsReadState<T> = {
  readonly api: HostApi | undefined;
  readonly data: T | undefined;
  readonly error: string | undefined;
  readonly loading: boolean;
};

export function useHostSettingsRead<T>(hostId: string, read: Read<T>, topic?: HostEventName, enabled = true) {
  const focused = useIsFocused();
  const connection = useListened(solus.connections.changes, () => {
    const current = solus.connections.existing(hostId);
    return current?.state.readiness === "ready" ? current : undefined;
  });
  const generation = useListened(solus.connections.changes, () =>
    solus.connections.existing(hostId)?.state.sessionGeneration ?? 0,
  );
  const api = connection?.api;
  const active = enabled && focused && api !== undefined;
  const [state, setState] = useState<SettingsReadState<T>>({ api, data: undefined, error: undefined, loading: false });
  const request = useRef(0);
  const refresh = useCallback(() => {
    if (!api || !active) return;
    const id = ++request.current;
    setState((current) => current.api === api ? { ...current, loading: true } : { api, data: undefined, error: undefined, loading: true });
    void settle(() => read(api)).then((result) => {
      if (id !== request.current) return;
      setState((current) => result.ok
        ? { api, data: result.value, error: undefined, loading: false }
        : { api, data: current.api === api ? current.data : undefined, error: errorDisplayMessage(result.error, (text) => text) ?? "Could not load.", loading: false });
    });
  }, [api, read, active]);
  useEffect(() => {
    if (!active || !connection) return;
    refresh();
    const stopTopic = topic ? connection.events.subscribe(topic, refresh) : undefined;
    const foreground = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh();
    });
    return () => {
      request.current++;
      stopTopic?.();
      foreground.remove();
    };
  }, [active, connection, generation, topic, refresh]);
  const shown = state.api === api ? state : undefined;
  return {
    api,
    data: shown?.data,
    error: api ? shown?.error : "Reconnect to this host.",
    isRefreshing: shown?.loading === true && shown.data !== undefined,
    refresh,
  };
}
