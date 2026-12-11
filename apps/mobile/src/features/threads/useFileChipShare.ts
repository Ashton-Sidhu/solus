import * as Dialog from "../../components/ui/Dialog";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { useGT } from "gt-react-native";
import { m } from "../../i18n/messages";
import { useEffect, useRef } from "react";

import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import { solus } from "../../runtime";
import { fileChipShareSource, type FileChipTarget } from "./fileChipMenu";

export function useFileChipShare(
  environmentId: string,
  threadId: string,
  sourceIdentifier: string,
) {
  const gt = useGT();
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  return (target: FileChipTarget) => {
    const source = fileChipShareSource(target, threadId);
    if (!source || requestRef.current) return;
    const request = new AbortController();
    requestRef.current = request;
    void (async () => {
      const url = await solus.assetUrls.refresh(environmentId, source.resource, request.signal);
      if (request.signal.aborted) return;
      if (url === null)
        throw new Error(gt("The file could not be loaded. Reconnect and try again."));
      await downloadAndShareAttachment({
        url,
        attachment: source,
        signal: request.signal,
        sourceIdentifier,
      });
    })()
      .catch((error: unknown) => {
        if (!request.signal.aborted) {
          Dialog.alert(
            gt("Could not share file"),
            errorDisplayMessage(error, m) ?? gt("Try again."),
          );
        }
      })
      .finally(() => {
        if (requestRef.current === request) {
          requestRef.current = null;
        }
      });
  };
}
