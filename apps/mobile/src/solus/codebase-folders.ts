import { keepEqual } from "@solus/client-core/keep-equal";
import { codebaseIdFromScope, codebaseRepositoryCheckouts, codebaseScopeKey } from "@solus/client-core/codebases";
import { useListened } from "@solus-mobile/app/app-context";
import type { CodebaseHostMembers } from "@solus-mobile/features/codebases/codebases";
import type { Codebase } from "@solus/contracts/codebases";
import { ProjectId, type EnvironmentId, type ProjectTrackedFolder } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";
import {
  codebaseFolderRows,
  codebaseMembersOf,
  codebaseScannedFolders,
  projectPageCodebases,
  type CodebaseFolderRow,
  type ProjectCheckout,
  type ProjectPageCodebases,
} from "./codebase-rows";
import { hostCommand } from "./host-command";
import { solus } from "./runtime";


interface CodebaseHostTarget {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly codebaseId: string };
}

function onHost(
  hosts: readonly CodebaseHostMembers[],
  hostId: string,
): CodebaseHostMembers | undefined {
  return hosts.find((host) => host.hostId === hostId);
}

function hostAnswer<A>(select: (hosts: readonly CodebaseHostMembers[], hostId: string) => A) {
  const family = Atom.family((key: string) => {
    const [hostId, codebaseId]: [string, string] = JSON.parse(key);
    const read = () => {
      const hosts = solus.codebases.membersOf(codebaseId);
      return { value: select(hosts, hostId), waiting: onHost(hosts, hostId)?.state === "loading" };
    };
    return Atom.readable(
      (get) => {
        let shown = read();
        let isDisposed = false;
        let stop: (() => void) | undefined;
        queueMicrotask(() => {
          if (!isDisposed) stop = solus.codebases.watchMembers(codebaseId);
        });
        get.addFinalizer(() => {
          isDisposed = true;
          stop?.();
        });
        get.addFinalizer(
          solus.codebases.changes.subscribe(() => {
            const next = read();
            const value = keepEqual(next.value, shown.value);
            if (value === shown.value && next.waiting === shown.waiting) return;
            shown = { value, waiting: next.waiting };
            get.setSelf(AsyncResult.success<A, Error>(value, { waiting: next.waiting }));
          }),
        );
        return AsyncResult.success<A, Error>(shown.value, { waiting: shown.waiting });
      },
      () => void solus.codebases.refreshMembers(codebaseId),
    );
  });
  return (target: CodebaseHostTarget) =>
    family(JSON.stringify([target.environmentId, target.input.codebaseId]));
}

function installationIdOf(hostId: string): string {
  const host = solus.codebases.hosts().find((entry) => entry.hostId === hostId);
  if (!host?.isReady) throw new Error("This host is not ready. Wait until it is connected, then try again.");
  return host.installationId;
}

export const codebaseFolders = {
  listFolders: hostAnswer((hosts, hostId) => ({ folders: codebaseFolderRows(hosts, hostId) })),
  members: hostAnswer((hosts, hostId) => codebaseMembersOf(onHost(hosts, hostId))),
  scanFolders: hostAnswer((hosts, hostId) => ({
    folders: codebaseScannedFolders(onHost(hosts, hostId)),
  })),
  update: hostCommand(
    "codebases.folders.update",
    "host.use",
    async (
      environmentId,
      input: {
        readonly codebaseId: string;
        readonly trackFolders?: readonly Pick<ProjectTrackedFolder, "path" | "name">[];
        readonly untrackFolders?: readonly Pick<CodebaseFolderRow, "path" | "otherHost">[];
      },
    ) => {
      for (const folder of input.trackFolders ?? []) {
        await solus.codebases.addRoot(input.codebaseId, { hostId: environmentId, path: folder.path });
      }
      for (const folder of input.untrackFolders ?? []) {
        await solus.codebases.removeRoot(input.codebaseId, {
          installationId: folder.otherHost?.installationId ?? installationIdOf(environmentId),
          path: folder.path,
        });
      }
    },
  ),
};

function shownAnswers<A>() {
  const held = new Map<string, { revision: number; value: A }>();
  return (key: string, read: () => A): A => {
    const last = held.get(key);
    const revision = solus.codebases.revision;
    if (last?.revision === revision) return last.value;
    const next = read();
    const value = last ? keepEqual(next, last.value) : next;
    held.set(key, { revision, value });
    return value;
  };
}

const folderCodebases = shownAnswers<readonly Codebase[]>();
const pageCodebases = shownAnswers<ProjectPageCodebases>();

export function readFolderCodebases(hostId: string, path: string): readonly Codebase[] {
  return folderCodebases(JSON.stringify([hostId, path]), () =>
    solus.codebases.codebasesOfFolder(hostId, path),
  );
}

export function readProjectPageCodebases(
  checkouts: readonly ProjectCheckout[],
): ProjectPageCodebases {
  return pageCodebases(
    JSON.stringify(checkouts.map((checkout) => [checkout.hostId, checkout.path])),
    () => projectPageCodebases(solus.codebases, checkouts),
  );
}

export function usePullRequestCodebase(
  scope: string | undefined,
  environmentId: string | null,
  environments: readonly { environmentId: EnvironmentId; isEnabled: boolean }[],
) {
  const codebaseId = codebaseIdFromScope(scope);
  const codebases = useListened(solus.codebases.changes, () => solus.codebases.codebases());
  const revision = useListened(solus.codebases.changes, () => codebaseId ? solus.codebases.revision : 0);
  useEffect(() => {
    if (codebaseId) return solus.codebases.watchMembers(codebaseId);
  }, [codebaseId]);
  return useMemo(() => {
    const hosts = codebaseId ? solus.codebases.membersOf(codebaseId).filter(
      (host) => (!environmentId || host.hostId === environmentId) &&
        environments.some((environment) => environment.isEnabled && environment.environmentId === host.hostId),
    ) : [];
    const reachable = hosts.flatMap((host) =>
      host.presence === "ready" && host.hostId ? [{ ...host, hostId: host.hostId }] : [],
    );
    const pathsByHost = new Map<string, ProjectId[]>();
    for (const { host, path } of codebaseRepositoryCheckouts(reachable)) {
      const paths = pathsByHost.get(host.hostId) ?? [];
      paths.push(ProjectId.make(path));
      pathsByHost.set(host.hostId, paths);
    }
    return {
      codebaseId,
      exists: codebases.some((codebase) => codebase.id === codebaseId),
      choices: codebases.map((codebase) => ({
        id: codebaseScopeKey(codebase.id),
        title: `${codebase.name} (codebase)`,
        environmentId: "",
      })),
      pathsByHost,
      hasReachableHost: reachable.length > 0,
      loading: reachable.some((host) => host.state === "idle" || host.state === "loading"),
      errors: reachable.flatMap((host) => host.error ? [{ hostId: host.hostId, message: host.error }] : []),
    };
  }, [codebaseId, codebases, environmentId, environments, revision]);
}
