import { useAtomValue } from "@effect/atom-react";
import {
  ATLASSIAN_CLI_SERVER_ADDRESS,
  type AtlassianCliSetup,
  type AtlassianCliSetupRequest,
} from "@solus/contracts/atlassian-cli";
import type { Integration } from "@solus/contracts/integration-types";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";
import { mobileHost } from "../state/mobile-host";
import { useAtomCommand } from "../state/use-atom-command";
import { isAtlassianCliServer, newestSetup, rovoServerOf } from "./atlassian-cli-setup";
import { hostCommand } from "./host-command";
import { hostQuery } from "./host-query";
import { solus } from "./runtime";
import { useHostQueryRead } from "./use-host-settings-read";

interface AtlassianCliRead {
  readonly integration: Integration | null;
  readonly setup: AtlassianCliSetup | null;
}

function apiOf(hostId: string) {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return connection.api;
}

const atlassianCliServer = hostQuery(async (hostId, _input: null): Promise<AtlassianCliRead> => {
  const api = apiOf(hostId);
  const integration = (await api.integrationList()).find(isAtlassianCliServer) ?? null;
  const setup = integration
    ? await api.integrationCliSetup({ id: integration.id, action: "read" })
    : null;
  return { integration, setup };
}, 0);

const setupStep = hostCommand(
  "atlassian-cli:setup",
  "host.use",
  async (environmentId, request: AtlassianCliSetupRequest, _registry, check) => {
    const setup = await apiOf(environmentId).integrationCliSetup(request);
    check();
    return setup;
  },
);

type ServerChange =
  | { readonly kind: "add" }
  | { readonly kind: "sign-out" | "remove"; readonly id: string };

const serverChange = hostCommand(
  "atlassian-cli:server",
  "host.use",
  async (environmentId, change: ServerChange, registry, check): Promise<AtlassianCliRead | null> => {
    const api = apiOf(environmentId);
    try {
      if (change.kind === "add") {
        const integration = await api.integrationCreate({
          name: "Atlassian",
          url: ATLASSIAN_CLI_SERVER_ADDRESS,
        });
        const setup = await api.integrationCliSetup({ id: integration.id, action: "install" });
        check();
        return { integration, setup };
      }
      if (change.kind === "sign-out") await api.integrationDisconnect({ id: change.id });
      else await api.integrationRemove({ id: change.id });
      check();
      return null;
    } finally {
      registry.refresh(atlassianCliServer({ environmentId, input: null }));
    }
  },
);

export async function rovoServerAddress(hostId: string): Promise<string | null> {
  const page = await apiOf(hostId).integrationCatalogList({ query: "Atlassian", limit: 50 });
  return rovoServerOf(page.entries)?.url ?? null;
}

type WithoutId<Request> = Request extends { id: string } ? Omit<Request, "id"> : never;
export type AtlassianCliAction = Exclude<WithoutId<AtlassianCliSetupRequest>, { action: "read" }>;

function failureOf(result: AtomCommandResult<unknown, unknown>): string | null {
  if (!AsyncResult.isFailure(result)) return null;
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : String(error);
}

interface HeldSetup {
  readonly generation: number | undefined;
  readonly setup: AtlassianCliSetup;
}

function heldWith(
  current: HeldSetup | null,
  generation: number | undefined,
  setup: AtlassianCliSetup,
): HeldSetup {
  const held = current && current.generation === generation ? current.setup : null;
  return { generation, setup: newestSetup(held, setup) ?? setup };
}

interface ServerAnswer {
  readonly base: AtlassianCliRead | undefined;
  readonly integration: Integration | null;
}

export interface AtlassianCli {
  readonly phase: "loading" | "error" | "ready";
  readonly error: string | null;
  readonly integration: Integration | null;
  readonly setup: AtlassianCliSetup | null;
  readonly refresh: () => void;
  readonly add: () => Promise<string | null>;
  readonly send: (action: AtlassianCliAction) => Promise<string | null>;
  readonly signOut: () => Promise<string | null>;
  readonly remove: () => Promise<string | null>;
}

export function useAtlassianCli(hostId: string): AtlassianCli {
  const environmentId = EnvironmentId.make(hostId);
  const read = useHostQueryRead(
    environmentId,
    atlassianCliServer({ environmentId, input: null }),
    "integration.changed",
  );
  const host = useAtomValue(mobileHost(environmentId));
  const events = host?.events;
  const generation = host?.generation;
  const [held, setHeld] = useState<HeldSetup | null>(null);
  const [answer, setAnswer] = useState<ServerAnswer | null>(null);
  const sendStep = useAtomCommand(setupStep, { reportFailure: false });
  const sendChange = useAtomCommand(serverChange, { reportFailure: false });

  const keep = (setup: AtlassianCliSetup) =>
    setHeld((current) => heldWith(current, generation, setup));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the host's event while a screen reads the setup
  useEffect(() => {
    if (!events) return;
    return events.subscribe("integration.cliSetupChanged", (event) =>
      setHeld((current) => heldWith(current, generation, event.setup)),
    );
  }, [events, generation]);

  const data = read.data ?? undefined;
  const integration = answer && answer.base === data ? answer.integration : (data?.integration ?? null);
  const setup = integration
    ? newestSetup(data?.setup ?? null, held && held.generation === generation ? held.setup : null)
    : null;

  const change = async (input: ServerChange) => {
    const base = data;
    const result = await sendChange({ environmentId, input });
    if (AsyncResult.isSuccess(result)) {
      if (input.kind !== "sign-out") setAnswer({ base, integration: result.value?.integration ?? null });
      if (result.value?.setup) keep(result.value.setup);
    }
    return failureOf(result);
  };

  return {
    phase: data !== undefined ? "ready" : read.error ? "error" : "loading",
    error: data === undefined ? (read.error ?? null) : null,
    integration,
    setup,
    refresh: read.refresh,
    add: () => change({ kind: "add" }),
    send: async (action) => {
      if (!integration) return "Add the Atlassian CLI first.";
      const result = await sendStep({ environmentId, input: { ...action, id: integration.id } });
      if (AsyncResult.isSuccess(result)) keep(result.value);
      return failureOf(result);
    },
    signOut: () => (integration ? change({ kind: "sign-out", id: integration.id }) : Promise.resolve(null)),
    remove: () => (integration ? change({ kind: "remove", id: integration.id }) : Promise.resolve(null)),
  };
}
