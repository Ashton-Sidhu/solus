import type { AssetResource, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMemo } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useAssetUrlState } from "../../state/assets";

export const MOBILE_FULL_FILE_MAX_BYTES = 8 * 1024 * 1024;

const fullFileTextAtom = Atom.family((key: string) => {
  const [uri] = JSON.parse(key) as [string, string];
  return connectionAtomRuntime
    .atom(
      HttpClient.get(uri).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => {
          const length = Number(response.headers["content-length"] ?? Number.NaN);
          return Number.isFinite(length) && length <= MOBILE_FULL_FILE_MAX_BYTES
            ? response.text
            : Effect.succeed(null);
        }),
        Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store" }),
      ),
    )
    .pipe(Atom.withLabel(`full-file-text:${key}`));
});

const noFullFileTextAtom = Atom.make(AsyncResult.success(null));

export function useFullFileText(input: {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly cwd: string | null;
  readonly absolutePath: string | null;
  readonly revision: string;
}): string | null {
  const { threadId, absolutePath } = input;
  const resource = useMemo<AssetResource | null>(
    () =>
      absolutePath === null ? null
        : input.cwd ? { _tag: "draft-workspace-file", cwd: input.cwd, path: absolutePath, disposition: "attachment" }
        : threadId ? { _tag: "media-file", threadId, path: absolutePath, disposition: "attachment" } : null,
    [threadId, absolutePath, input.cwd],
  );
  const assetUrl = useAssetUrlState(input.environmentId, resource, input.revision);
  const uri = resource !== null && assetUrl._tag === "Success" ? assetUrl.url : null;
  const result = useAtomValue(
    uri === null ? noFullFileTextAtom : fullFileTextAtom(JSON.stringify([uri, input.revision])),
  );
  return AsyncResult.isSuccess(result) ? result.value : null;
}
