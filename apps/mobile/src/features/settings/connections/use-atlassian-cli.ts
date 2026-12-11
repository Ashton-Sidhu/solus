import type { AtlassianCliSetup } from "@solus/contracts/atlassian-cli";
import type { Integration } from "@solus/contracts/integration-types";
import type { AtlassianCliAction } from "@solus-mobile/features/settings/atlassian-cli-connection";
import { errorMessage } from "@solus-mobile/features/settings/integrations";
import { settle } from "@solus-mobile/lib/settle";
import { rovoServerOf } from "./atlassian-cli-setup";
import { solus } from "../../../runtime";
import { useHostRead } from "../use-host-settings-read";

export async function rovoServerAddress(hostId: string): Promise<string | null> {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  const page = await connection.api.integrationCatalogList({ query: "Atlassian", limit: 50 });
  return rovoServerOf(page.entries)?.url ?? null;
}

async function failureOf(run: () => Promise<void>): Promise<string | null> {
  const result = await settle(run);
  return result.ok ? null : errorMessage(result.error);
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
  const read = useHostRead(solus.atlassianCli.server, hostId, null);
  const server = read.data;
  return {
    phase: server ? "ready" : read.error ? "error" : "loading",
    error: server ? null : (read.error ?? null),
    integration: server?.integration ?? null,
    setup: server?.setup ?? null,
    refresh: read.refresh,
    add: () => failureOf(() => solus.atlassianCli.add(hostId)),
    send: (action) => failureOf(() => solus.atlassianCli.send(hostId, action)),
    signOut: () => failureOf(() => solus.atlassianCli.signOut(hostId)),
    remove: () => failureOf(() => solus.atlassianCli.remove(hostId)),
  };
}
