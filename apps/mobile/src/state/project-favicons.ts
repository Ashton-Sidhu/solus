import { createProjectFaviconUrlAtomFamily } from "@t3tools/client-runtime/state/assets";
import { projectIconCells, type ProjectIconCell } from "@solus/client-core/project-icon";
import { hostPathBaseName } from "@solus/contracts/host-path";
import { EnvironmentId, type AssetCreateUrlResult } from "@t3tools/contracts";
import { isProjectFaviconFallbackUrl } from "@t3tools/shared/projectFavicon";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { readProjectFaviconColor } from "../lib/projectFaviconColor";
import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";
import { findProjectFavicon } from "../solus/project-favicon";

import { mobileHost } from "./mobile-host";

export const projectFaviconUrlAtom = createProjectFaviconUrlAtomFamily({
  imageCache: projectFaviconDatabaseCache,
  preparedConnection: (id) => Atom.make((get) => Option.fromNullOr(get(mobileHost(id)))),
  createUrl: ({ environmentId, input: { resource } }) =>
    Atom.make((get): Effect.Effect<AssetCreateUrlResult, string> => {
      const host = get(mobileHost(environmentId));
      if (!host || resource._tag !== "project-favicon") return Effect.fail("Host unavailable");
      return Effect.tryPromise({
        try: () => findProjectFavicon(host.api, resource.cwd, resource.path),
        catch: () => "Project icon unavailable",
      });
    }),
});

export const projectFaviconColorAtom = Atom.family((url: string) =>
  Atom.make(
    Effect.tryPromise({
      try: () => readProjectFaviconColor(url),
      catch: () => "Project icon color unavailable",
    }),
  ).pipe(Atom.setIdleTTL("10 minutes")),
);

const PROJECT_FOLDERS_READ = 8;

export interface ProjectIconFolder {
  readonly name: string;
  readonly roots: readonly { readonly hostId: string; readonly path: string; readonly container?: boolean | undefined }[];
}

const containerRepositoriesAtom = Atom.family((key: string) => {
  const [hostId, path]: [string, string] = JSON.parse(key);
  return Atom.make((get): Effect.Effect<string[], string> => {
    const host = get(mobileHost(EnvironmentId.make(hostId)));
    if (!host) return Effect.fail("Host unavailable");
    return Effect.tryPromise({
      try: async () => {
        const scan = await host.api.projectScanFolder(path);
        return scan.members
          .filter((member) => member.discovered && member.state === "git")
          .map((member) => member.path);
      },
      catch: () => "Project folders unavailable",
    });
  }).pipe(Atom.setIdleTTL("10 minutes"));
});

const projectIconCellsFamily = Atom.family((key: string) => {
  const folders: readonly ProjectIconFolder[] = JSON.parse(key);
  return Atom.make((get): ProjectIconCell<string>[] => {
    const read = folders.flatMap(({ name, roots }) => {
      const container = roots.find((root) => root.container);
      if (!container) return [{ name, places: roots.map((root) => ({ hostId: root.hostId, path: root.path })) }];
      const repositories = AsyncResult.getOrElse(
        get(containerRepositoriesAtom(JSON.stringify([container.hostId, container.path]))),
        () => [],
      );
      return repositories.map((path) => ({
        name: hostPathBaseName(path),
        places: [{ hostId: container.hostId, path }],
      }));
    });
    const cells = read.slice(0, PROJECT_FOLDERS_READ).map(({ name, places }) => {
      for (const place of places) {
        const url = get(
          projectFaviconUrlAtom({ environmentId: EnvironmentId.make(place.hostId), cwd: place.path, faviconPath: null }),
        );
        if (url && !isProjectFaviconFallbackUrl(url)) return { name, favicon: url };
      }
      return { name, favicon: null };
    });
    return projectIconCells(cells, (a, b) => a === b);
  });
});

export function projectIconCellsAtom(folders: readonly ProjectIconFolder[]) {
  return projectIconCellsFamily(
    JSON.stringify(
      folders.map(({ name, roots }) => ({
        name,
        roots: roots.map(({ hostId, path, container }) => ({ hostId, path, container })),
      })),
    ),
  );
}
