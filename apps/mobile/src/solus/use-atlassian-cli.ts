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

/** One read of a host: the person's Atlassian CLI server there, and their setup of it. */
interface AtlassianCliRead {
  readonly integration: Integration | null;
  readonly setup: AtlassianCliSetup | null;
}

function apiOf(hostId: string) {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return connection.api;
}

/** Read again on `integration.changed`, when the app returns, and after a reconnect (`hostQuery`). */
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

/** `add` makes the record and starts the install at once; the two ways out read the server again. */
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

/** The address of the Rovo MCP server, from the catalog of the host. The phone has no catalog of its own. */
export async function rovoServerAddress(hostId: string): Promise<string | null> {
  const page = await apiOf(hostId).integrationCatalogList({ query: "Atlassian", limit: 50 });
  return rovoServerOf(page.entries)?.url ?? null;
}

type WithoutId<Request> = Request extends { id: string } ? Omit<Request, "id"> : never;
/** One step of the setup that the person asks for. `read` is the hook's own. */
export type AtlassianCliAction = Exclude<WithoutId<AtlassianCliSetupRequest>, { action: "read" }>;

function failureOf(result: AtomCommandResult<unknown, unknown>): string | null {
  if (!AsyncResult.isFailure(result)) return null;
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : String(error);
}

/** A copy of the setup from an event or an answer, with the connection it came on. */
interface HeldSetup {
  readonly generation: number | undefined;
  readonly setup: AtlassianCliSetup;
}

/** The copy to hold after `setup` arrived: a copy from an older connection does not count. */
function heldWith(
  current: HeldSetup | null,
  generation: number | undefined,
  setup: AtlassianCliSetup,
): HeldSetup {
  const held = current && current.generation === generation ? current.setup : null;
  return { generation, setup: newestSetup(held, setup) ?? setup };
}

/** The host's answer to an add or a remove, shown until the next read of the host replaces the one it applies to. */
interface ServerAnswer {
  readonly base: AtlassianCliRead | undefined;
  readonly integration: Integration | null;
}

export interface AtlassianCli {
  /** `loading`: the host did not answer the first read yet. */
  readonly phase: "loading" | "error" | "ready";
  readonly error: string | null;
  /** The person's Atlassian CLI server on the host. Null when they did not add one. */
  readonly integration: Integration | null;
  readonly setup: AtlassianCliSetup | null;
  readonly refresh: () => void;
  /** Each command answers with the reason when the host refused, else null. */
  readonly add: () => Promise<string | null>;
  readonly send: (action: AtlassianCliAction) => Promise<string | null>;
  readonly signOut: () => Promise<string | null>;
  readonly remove: () => Promise<string | null>;
}

/**
 * The person's Atlassian CLI server on one host and their setup of it
 * (docs/plans/atlassian-cli-server.md §15). The host owns the setup: this
 * keeps the copy with the highest revision from the read, the answers, and
 * `integration.cliSetupChanged`, and a new connection starts from a new read.
 */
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
      // The record stays after a sign-out; an add or a remove changes it.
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
