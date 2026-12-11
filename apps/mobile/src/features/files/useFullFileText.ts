import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { useEffect, useState } from "react";

import { solus } from "../../runtime";

export const MOBILE_FULL_FILE_MAX_BYTES = 8 * 1024 * 1024;

async function readFullFileText(uri: string, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(uri, { cache: "no-store", signal });
  if (!response.ok) return null;
  const length = Number(response.headers.get("content-length") ?? Number.NaN);
  return Number.isFinite(length) && length <= MOBILE_FULL_FILE_MAX_BYTES ? response.text() : null;
}

export function useFullFileText(input: {
  readonly hostId: string | null;
  readonly cwd: string | null;
  readonly absolutePath: string | null;
  readonly revision: string;
}): string | null {
  const { hostId, cwd, absolutePath, revision } = input;
  const signed = useHostQuery(
    solus.files.assets,
    hostId && cwd && absolutePath
      ? solus.files.assets.key(hostId, { cwd, path: absolutePath, download: true, revision })
      : null,
  );
  const uri = signed.data?.url ?? null;
  const [loaded, setLoaded] = useState<{ readonly uri: string; readonly text: string | null } | null>(
    null,
  );
  useEffect(() => {
    if (uri === null) return;
    const controller = new AbortController();
    readFullFileText(uri, controller.signal).then(
      (text) => {
        if (!controller.signal.aborted) setLoaded({ uri, text });
      },
      () => {},
    );
    return () => controller.abort();
  }, [uri]);
  return loaded !== null && loaded.uri === uri ? loaded.text : null;
}
