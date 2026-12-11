import { useHostQuery } from "@solus-mobile/app/use-host-query";

import { solus } from "../../runtime";

export function useWorkspaceFileAssetUrlState(
  hostId: string | null,
  cwd: string | null,
  path: string | null,
) {
  const key = hostId && cwd && path ? solus.files.assets.key(hostId, { cwd, path }) : null;
  const signed = useHostQuery(solus.files.assets, key);
  return {
    uri: signed.data?.url ?? null,
    failed: signed.error !== null,
    refresh: signed.refresh,
    resolve: async () =>
      key === null
        ? null
        : solus.files.assets.fetch(key, { refresh: true }).then(
            (asset) => asset.url,
            () => null,
          ),
  };
}
