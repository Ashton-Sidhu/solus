import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { isHostUnreachable } from "@solus-mobile/lib/host-query";
import { settle } from "@solus-mobile/lib/settle";
import * as Dialog from "../components/ui/Dialog";
import { msg, useMessages } from "gt-react-native";
import { m } from "../i18n/messages";
import { filePreviewDelimiter, parseDelimitedPreview } from "@solus-mobile/lib/shared/delimitedPreview";
import {
  FilePreviewDecodeError,
  filePreviewKind,
  type FilePreviewKind,
  FILE_TEXT_PREVIEW_MAX_BYTES,
} from "@solus-mobile/lib/shared/filePreview";
import { fetch } from "expo/fetch";
import { File } from "expo-file-system";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { readFilePreviewResponse } from "../features/files/filePreviewResponse";
import type { FileBackedComposerAttachment } from "./composerImages";
import { loadLocalAttachmentPreview } from "./localAttachmentPreview";
import { downloadAndShareAttachment, shareLocalAttachment } from "./attachmentDownload";
import { useFreshAssetUrl, useRefreshAssetUrl } from "@solus-mobile/app/use-asset-url";
import type { AssetResource } from "@solus-mobile/lib/client/contracts/assets";
import { solus } from "../runtime";
import { attachmentDocumentPresentation } from "./attachmentDocumentPresentation";

const isLocalUri = (uri: string) => /^(file|content):/.test(uri);

const STALE_URL_MS = 5 * 60_000;

interface AttachmentTextSource {
  readonly uri: string;
  readonly authorizedAt: number | null;
  readonly environmentId: string | null;
  readonly resource: AssetResource;
  readonly sizeBytes: number;
  readonly revision: number;
}

async function readAttachmentText(source: AttachmentTextSource, signal: AbortSignal) {
  if (isLocalUri(source.uri)) {
    return readFilePreviewResponse(
      { ok: true, body: new File(source.uri).readableStream() },
      signal,
    );
  }
  let target = source.uri;
  if (source.authorizedAt === null || Date.now() - source.authorizedAt > STALE_URL_MS) {
    const refreshed =
      source.environmentId === null
        ? null
        : await solus.assetUrls.refresh(source.environmentId, source.resource, signal).catch(() => null);
    if (!refreshed) throw new Error(m(msg("Reconnect to this environment and try again.")));
    target = refreshed;
  }
  const response = await fetch(target, {
    signal,
    headers: {
      ...(source.sizeBytes > 0 ? { Range: `bytes=0-${FILE_TEXT_PREVIEW_MAX_BYTES}` } : {}),
      ...(source.revision > 0 ? { "Cache-Control": "no-cache" } : {}),
    },
  });
  return readFilePreviewResponse(response, signal);
}

interface AttachmentTextRead {
  readonly source: AttachmentTextSource;
  readonly content: { readonly text: string; readonly truncated: boolean } | null;
  readonly error: string | null;
  readonly unreadable: boolean;
}

function useAttachmentText(source: AttachmentTextSource | null): AttachmentTextRead | null {
  const [read, setRead] = useState<AttachmentTextRead | null>(null);
  useEffect(() => {
    if (source === null) return;
    const controller = new AbortController();
    void settle(() => readAttachmentText(source, controller.signal)).then((result) => {
      if (controller.signal.aborted) return;
      setRead(
        result.ok
          ? { source, content: result.value, error: null, unreadable: false }
          : result.error instanceof FilePreviewDecodeError
            ? { source, content: null, error: null, unreadable: true }
            : {
                source,
                content: null,
                error: errorDisplayMessage(result.error, m) ?? m(msg("Could not read this file.")),
                unreadable: false,
              },
      );
    });
    return () => controller.abort();
  }, [source]);
  return read?.source === source ? read : null;
}

interface LocalPreviewLoad {
  readonly key: string;
  readonly uri: string | null;
  readonly error: Error | null;
}

function useLocalPreview(attachment: FileBackedComposerAttachment | null) {
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LocalPreviewLoad | null>(null);
  const key = attachment ? `${attachment.id}\u0000${attachment.fileUri}\u0000${attempt}` : null;
  const loadFile = useEffectEvent((signal: AbortSignal) =>
    attachment ? loadLocalAttachmentPreview(attachment, signal) : Promise.resolve(null),
  );
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    let dispose: (() => void) | null = null;
    void loadFile(controller.signal).then(
      (file) => {
        if (controller.signal.aborted) return file?.dispose();
        if (file === null) return;
        dispose = file.dispose;
        setLoad({ key, uri: file.uri, error: null });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({
          key,
          uri: null,
          error: new Error(
            errorDisplayMessage(cause, m) ?? m(msg("The local file is unavailable.")),
            { cause },
          ),
        });
      },
    );
    return () => {
      controller.abort();
      dispose?.();
    };
  }, [key]);
  const current = load?.key === key ? load : null;
  return {
    uri: current?.uri ?? null,
    error: current?.error ?? null,
    retry: () => setAttempt((value) => value + 1),
  };
}

function shownAs(kind: FilePreviewKind, needsText: boolean, read: AttachmentTextRead | null) {
  return read?.unreadable ? { kind: "unsupported" as const, needsText: false } : { kind, needsText };
}

export function useAttachmentDocument(input: {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly attachmentId: string;
  readonly environmentId: string | null;
  readonly attachment: FileBackedComposerAttachment | null;
}) {
  const resolve = useMessages();
  const kind = filePreviewKind(input, { richDocuments: false });
  const delimiter = filePreviewDelimiter(input);
  const shareController = useRef<AbortController | null>(null);
  useEffect(() => () => shareController.current?.abort(), []);
  const resource = useMemo(
    () => ({
      _tag: "attachment" as const,
      attachmentId: input.attachmentId,
      fileName: input.name,
      mimeType: input.mimeType,
      disposition: "inline" as const,
    }),
    [input.attachmentId, input.name, input.mimeType],
  );
  const environmentId = input.attachment ? null : input.environmentId;
  const refresh = useRefreshAssetUrl(solus.assetUrls, environmentId, resource);
  const [rendered, setRendered] = useState(true);
  const [revision, setRevision] = useState(0);
  const [sharing, setSharing] = useState(false);
  const attachment = input.attachment;
  const localPreview = useLocalPreview(attachment);
  const remote = useFreshAssetUrl(solus.assetUrls, environmentId, attachment ? null : resource);
  const uri = attachment ? localPreview.uri : remote.url;
  const needsText = kind === "text" || kind === "markdown" || (kind === "html" && !rendered);
  const { authorizedAt } = remote;
  const { sizeBytes } = input;
  const textSource = useMemo(
    () =>
      uri && needsText
        ? { uri, authorizedAt, environmentId, resource, sizeBytes, revision }
        : null,
    [uri, needsText, authorizedAt, environmentId, resource, sizeBytes, revision],
  );
  const text = useAttachmentText(textSource);
  const content = text?.content ?? null;
  const contentError = text?.error ?? null;
  const table = useMemo(
    () =>
      content && delimiter
        ? parseDelimitedPreview(content.text, delimiter, { inputComplete: !content.truncated })
        : null,
    [content, delimiter],
  );
  const presentation = attachmentDocumentPresentation({
    kind,
    hasTable: table !== null,
    hasEnvironment: input.environmentId !== null,
    rendered,
  });
  const error = attachment
    ? localPreview.error &&
      (localPreview.error.message || resolve(msg("The local file is unavailable.")))
    : remote.error
      ? isHostUnreachable(remote.error)
        ? resolve(msg("Reconnect to this environment and try again."))
        : (errorDisplayMessage(remote.error, m) ?? resolve(msg("The attachment is unavailable.")))
      : null;
  const share = async () => {
    if (!uri || sharing) return;
    setSharing(true);
    const controller = new AbortController();
    shareController.current = controller;
    const request = {
      attachment: { name: input.name, mimeType: input.mimeType },
      signal: controller.signal,
    };
    const result = await settle(async () => {
      if (isLocalUri(uri)) await shareLocalAttachment({ ...request, uri });
      else await downloadAndShareAttachment({ ...request, url: (await refresh()) ?? uri });
    });
    if (shareController.current === controller) shareController.current = null;
    if (controller.signal.aborted) return;
    setSharing(false);
    if (!result.ok) {
      Dialog.alert(
        m(msg("Could not share file")),
        errorDisplayMessage(result.error, m) ?? m(msg("Please try again.")),
      );
    }
  };
  return {
    ...shownAs(kind, needsText, text),
    ...presentation,
    uri,
    resource,
    content,
    table,
    error: error ?? contentError,
    rendered,
    setRendered,
    revision,
    retry: () => {
      setRevision((value) => value + 1);
      if (attachment) localPreview.retry();
      else remote.refresh();
    },
    share,
    sharing,
  };
}
