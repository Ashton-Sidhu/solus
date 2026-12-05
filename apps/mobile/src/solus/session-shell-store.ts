import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { SessionShellStore } from "@solus-mobile/features/threads/session-shell";
import { runtime } from "../lib/runtime";
import { MobileDatabase, openSyncClientDatabase } from "../persistence/mobile-database";

const SCHEMA_VERSION = 1;
const cacheKey = (scope: string) => `solus-session-shell:v${SCHEMA_VERSION}:${scope}`;

const withDatabase = <A, E>(use: (database: MobileDatabase["Service"]) => Effect.Effect<A, E>) =>
  runtime.runPromise(MobileDatabase.pipe(Effect.flatMap(use)));

export const sessionShellStore: SessionShellStore = {
  loadSync: (hostId, scope) => {
    const db = openSyncClientDatabase();
    if (!db) return null;
    try {
      const row = db.getFirstSync<{ readonly payload: string }>(
        "SELECT payload FROM client_cache WHERE environment_id = ? AND kind = 'shell' AND cache_key = ?",
        EnvironmentId.make(hostId),
        cacheKey(scope),
      );
      return row?.payload ?? null;
    } catch {
      return null;
    }
  },
  load: (hostId, scope) =>
    withDatabase((database) => database.loadCache(EnvironmentId.make(hostId), "shell", cacheKey(scope))).then(
      Option.getOrNull,
    ),
  save: (hostId, scope, payload) =>
    withDatabase((database) =>
      database.saveCache(EnvironmentId.make(hostId), "shell", cacheKey(scope), SCHEMA_VERSION, payload),
    ),
  forget: (hostId) => withDatabase((database) => database.clearCacheKind(EnvironmentId.make(hostId), "shell")),
};
