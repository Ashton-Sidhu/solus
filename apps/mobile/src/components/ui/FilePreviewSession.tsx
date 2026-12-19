import { isAssetNotFoundError } from "@solus-mobile/lib/client/contracts/assets";
import { msg, useGT } from "gt-react-native";
import * as Dialog from "./Dialog";
import { createContext, useContext, useEffect, useEffectEvent, useState, type ComponentType } from "react";

import { DraftImageEditor } from "../../features/threads/DraftImageEditor";
import { readDraftImage } from "../../lib/draftImageAttachment";
import { loadLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import {
  downloadAndShareAttachment,
  downloadAttachmentForPreview,
  nativeViewerErrorMessage,
  shareLocalAttachment,
} from "../../lib/attachmentDownload";
import { usePreviewPresentation } from "../../lib/previewPresentation";
import { m } from "../../i18n/messages";
import { solus } from "../../runtime";
import {
  filePreviewGallery,
  filePreviewKey,
  filePreviewName,
  filePreviewSourceIdentifier,
} from "../../lib/filePreviewGallery";
import { FilePreviewGallery } from "./FilePreviewGallery";
import type { MediaActionsSource } from "../../lib/mediaActionsSource";
import type {
  AttachPreviewImage,
  FilePreviewImage,
  FilePreviewItem,
  FilePreviewModalProps,
  FilePreviewSource,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";

export const PreviewImageAttachment = createContext<AttachPreviewImage | undefined>(undefined);

interface FilePreviewSessionOptions {
  readonly progressiveGallery: boolean;
  readonly Viewer: ComponentType<FilePreviewViewerProps>;
}

type PreviewResolutionError = Error & {
  readonly _tag: "PreviewResolutionError";
  readonly cause: unknown;
  readonly fallbackMessage: string;
};

function previewResolutionError(cause: unknown, fallbackMessage: string): PreviewResolutionError {
  return Object.assign(new Error(fallbackMessage), {
    name: "PreviewResolutionError",
    _tag: "PreviewResolutionError" as const,
    cause,
    fallbackMessage,
  });
}

function isPreviewResolutionError(error: unknown): error is PreviewResolutionError {
  return error instanceof Error && "_tag" in error && error._tag === "PreviewResolutionError";
}

function remotePreviewFailureMessage(error: unknown): string {
  if (!isAssetNotFoundError(error)) {
    return m(
      msg("Reconnect to this environment and try again. The file may have been moved or deleted."),
    );
  }
  const path = error.checkedPath ?? ("path" in error.resource ? error.resource.path : undefined);
  return path ? m(msg("The file was not found at {path}.", { path })) : error.message;
}

interface ResolvedPreviewUri {
  readonly uri: string;
  readonly dispose?: () => void;
}

async function resolvePreviewUri(
  item: FilePreviewItem,
  signal: AbortSignal,
): Promise<ResolvedPreviewUri | null> {
  if ("uri" in item) return { uri: item.uri };
  if ("attachment" in item) {
    return loadLocalAttachmentPreview(item.attachment, signal).catch((error: unknown) => {
      throw previewResolutionError(error, m(msg("Attach the file again and retry.")));
    });
  }
  const url = await (
    item.resolveUrl
      ? item.resolveUrl(true)
      : solus.assetUrls.refresh(item.environmentId, item.resource, signal)
  )
    .then((value) => {
      if (!value) throw new Error(m(msg("Reconnect to this environment and try again.")));
      return value;
    })
    .catch((error: unknown) => {
      throw previewResolutionError(error, remotePreviewFailureMessage(error));
    });
  return { uri: url + (item.srcFragment ?? "") };
}

async function loadPreviewImage(item: FilePreviewItem, signal: AbortSignal) {
  const resolved = await resolvePreviewUri(item, signal);
  if (!resolved) return null;
  const { uri, dispose } = resolved;
  if (signal.aborted) {
    dispose?.();
    return null;
  }
  const name = filePreviewName(item);
  if (/^(file|content):/i.test(uri)) return { uri, name, dispose: dispose ?? (() => {}) };
  try {
    const downloaded = await downloadAttachmentForPreview({
      url: uri,
      attachment: { name, mimeType: item.mimeType ?? "image/*" },
      signal,
      allowInlineImage: true,
    });
    return downloaded && { uri: downloaded.uri, name, dispose: downloaded.dispose };
  } finally {
    dispose?.();
  }
}

export function attachPreviewItem(attach: AttachPreviewImage, item: FilePreviewItem) {
  return attach("resource" in item ? item.environmentId : undefined, (signal) => loadPreviewImage(item, signal));
}

export function AnnotatePreview(props: {
  item: FilePreviewItem;
  attach: AttachPreviewImage;
  onClose: () => void;
}) {
  const { item, attach } = props;
  const gt = useGT();
  const [controller] = useState(() => new AbortController());
  useEffect(() => () => controller.abort(), [controller]);
  const name = filePreviewName(item);
  return (
    <DraftImageEditor
      name={name}
      readImage={async () => {
        const local = await loadPreviewImage(item, controller.signal);
        if (!local) throw new Error(gt("Could not load the image."));
        try {
          return await readDraftImage(local.uri, item.mimeType);
        } finally {
          local.dispose();
        }
      }}
      onSave={async (pngBase64) => {
        const saved = await attach("resource" in item ? item.environmentId : undefined,
          async () => ({ name, pngBase64 }));
        if (!saved) throw new Error(gt("Could not save the edited image. Try again or cancel."));
      }}
      onClose={props.onClose}
    />
  );
}

function pdfActionsSource(item: FilePreviewItem): MediaActionsSource {
  const metadata = {
    name: filePreviewName(item),
    mimeType: item.mimeType ?? "application/pdf",
    ...(item.sourceIdentifier ? { sourceIdentifier: item.sourceIdentifier } : {}),
  };
  if ("uri" in item) return { ...metadata, uri: item.uri };
  if ("attachment" in item) return { ...metadata, attachment: item.attachment };
  return { ...metadata, environmentId: item.environmentId, resource: item.resource };
}

function ResolvedFilePreview(
  props: FilePreviewSessionOptions & {
    readonly source: FilePreviewSource;
    readonly attachImage?: AttachPreviewImage | undefined;
    readonly onRequestClose: () => void;
    readonly onOpenError?: (error: unknown) => void;
    readonly onPresent: (isFinished: () => boolean) => void;
    readonly onAttachFile?: FilePreviewModalProps["onAttachFile"];
  },
) {
  const gt = useGT();
  const { progressiveGallery, Viewer } = props;
  const [editing, setEditing] = useState<{ item: FilePreviewItem; attach: AttachPreviewImage } | null>(null);
  const [items] = useState(() => filePreviewGallery(props.source, []));
  const selectedKey = filePreviewKey(props.source);
  const selectedIndex = items.findIndex((item) => filePreviewKey(item) === selectedKey);
  const [uris, setUris] = useState<readonly (string | null | undefined)[]>(() =>
    items.map((item) => ("uri" in item ? item.uri : undefined)),
  );
  const onResolutionError = useEffectEvent((error: PreviewResolutionError) => {
    if (props.onOpenError) props.onOpenError(error.cause);
    else Dialog.alert(gt("Could not open preview"), error.fallbackMessage);
    props.onRequestClose();
  });
  useEffect(() => {
    const controller = new AbortController();
    const leases: (() => void)[] = [];
    const settle = (index: number, uri: string | null) =>
      setUris((current) => current.map((value, at) => (at === index ? uri : value)));
    items.forEach((item, index) => {
      if ("uri" in item) return;
      void resolvePreviewUri(item, controller.signal).then(
        (resolved) => {
          if (controller.signal.aborted) return resolved?.dispose?.();
          if (resolved?.dispose) leases.push(resolved.dispose);
          settle(index, resolved?.uri ?? null);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          if (index !== selectedIndex) return settle(index, null);
          controller.abort();
          onResolutionError(
            isPreviewResolutionError(error)
              ? error
              : previewResolutionError(error, m(msg("Try again."))),
          );
        },
      );
    });
    return () => {
      controller.abort();
      for (const dispose of leases) dispose();
    };
  }, [items, selectedIndex]);
  const selected = { ...items[selectedIndex]!, name: filePreviewName(items[selectedIndex]!) };
  if (selected.kind === "image") {
    if (!progressiveGallery && uris.some((uri) => uri === undefined)) return null;
    if (editing) return <AnnotatePreview {...editing} onClose={props.onRequestClose} />;
    const attach = props.attachImage;
    const images: FilePreviewImage[] = items.map((item, index) => {
      const uri = uris[index];
      return {
        ...item,
        name: filePreviewName(item),
        sourceIdentifier: filePreviewSourceIdentifier(item),
        onAnnotate: attach ? () => setEditing({ item, attach }) : item.onAnnotate,
        ...(uri ? { uri } : uri === null ? { failed: true } : {}),
      };
    });
    const onAttachImage = (image: FilePreviewImage) => {
      const index = images.indexOf(image);
      const item = items[index];
      if (!attach || !item || !image.uri || image.failed) return;
      void attachPreviewItem(attach, item);
    };
    return (
      <Viewer
        source={{ kind: "image", images, selectedIndex, onAttachImage: attach ? onAttachImage : undefined }}
        onRequestClose={props.onRequestClose}
        onAttachFile={props.onAttachFile}
        onPresent={props.onPresent}
        {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
      />
    );
  }
  const uri = uris[selectedIndex];
  if (!uri) return null;
  const onOpenError = (error: unknown) => {
    if (props.onOpenError) return props.onOpenError(error);
    Dialog.alert(gt("Could not open preview"), nativeViewerErrorMessage(error), [
      { text: gt("Cancel"), style: "cancel" },
      ...(selected.kind === "document"
        ? [
            {
              text: gt("Save or share"),
              onPress: () => {
                const input = {
                  attachment: {
                    name: selected.name,
                    mimeType: selected.mimeType ?? "application/octet-stream",
                  },
                  signal: new AbortController().signal,
                };
                const sharing = /^(file|content):/.test(uri)
                  ? shareLocalAttachment({ ...input, uri })
                  : downloadAndShareAttachment({ ...input, url: uri });
                void sharing.catch(() =>
                  Dialog.alert(gt("Could not share file"), gt("Please try again.")),
                );
              },
            },
          ]
        : []),
    ]);
  };
  const actionsSource =
    selected.kind === "pdf" ? (selected.actionsSource ?? pdfActionsSource(selected)) : undefined;
  return (
    <Viewer
      source={{
        ...selected,
        kind: selected.kind,
        uri,
        ...(actionsSource ? { actionsSource } : {}),
      }}
      onRequestClose={props.onRequestClose}
      onOpenError={onOpenError}
      onAttachFile={props.onAttachFile}
      onPresent={props.onPresent}
    />
  );
}

export function FilePreviewSession(props: FilePreviewModalProps & FilePreviewSessionOptions) {
  const group = useContext(FilePreviewGallery);
  const attachImage = useContext(PreviewImageAttachment);
  const source =
    props.source === null
      ? null
      : { ...props.source, gallery: filePreviewGallery(props.source, group) };
  usePreviewPresentation(source && filePreviewKey(source), props.onRequestClose);
  const [opening, setOpening] = useState<{
    readonly source: FilePreviewModalProps["source"];
    readonly count: number;
    readonly presented: { readonly isFinished: () => boolean } | null;
  }>({ source: props.source, count: 0, presented: null });
  if (opening.source !== props.source) {
    const sameItem =
      opening.source !== null &&
      props.source !== null &&
      filePreviewKey(opening.source) === filePreviewKey(props.source);
    const reopened = sameItem && opening.presented?.isFinished() === true;
    setOpening({
      source: props.source,
      count: opening.count + (reopened ? 1 : 0),
      presented: sameItem && !reopened ? opening.presented : null,
    });
  }
  const { count } = opening;
  const onPresent = (isFinished: () => boolean) =>
    setOpening((current) =>
      current.count === count && current.presented === null
        ? { ...current, presented: { isFinished } }
        : current,
    );

  if (!source) return null;
  return (
    <ResolvedFilePreview
      key={`${opening.count}:${filePreviewKey(source)}`}
      source={source}
      attachImage={attachImage}
      onRequestClose={props.onRequestClose}
      progressiveGallery={props.progressiveGallery}
      Viewer={props.Viewer}
      onAttachFile={props.onAttachFile}
      onPresent={onPresent}
      {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
    />
  );
}
