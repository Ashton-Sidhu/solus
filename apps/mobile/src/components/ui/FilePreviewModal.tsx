import * as Dialog from "./Dialog";
import { requireNativeModule } from "expo";
import { msg, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { m } from "../../i18n/messages";
import type {
  FilePreviewImage,
  FilePreviewModalProps,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";
import { FilePreviewSession } from "./FilePreviewSession";

export type {
  FilePreviewItem,
  FilePreviewSource,
  ResolvedFilePreviewSource,
} from "./FilePreviewModal.types";

const NativeControls = requireNativeModule<{
  presentFile(
    uri: string,
    name: string,
    sourceIdentifier: string,
    identifier: string,
  ): Promise<void>;
  presentFiles(
    uris: readonly (string | null)[],
    names: readonly string[],
    selectedIndex: number,
    sourceIdentifiers: readonly string[],
    identifier: string,
  ): Promise<void>;
  updateFile(identifier: string, index: number, uri: string | null): Promise<void>;
  dismissFile(identifier: string): Promise<void>;
  setFilePreviewAttachTitle?(identifier: string, title: string | null): Promise<void>;
  addListener(
    event: "filePreviewAttach",
    listener: (event: { identifier: string; index: number }) => void,
  ): { remove(): void };
  isFilePreviewFinished(identifier: string): boolean;
}>("T3NativeControls");

const nativeUri = (image: FilePreviewImage) => (image.failed ? null : image.uri);

function NativeFilePreview(props: FilePreviewViewerProps) {
  const gt = useGT();
  const identifier = useId();
  const [presented] = useState(props.source);
  const delivered = useRef<(string | null | undefined)[]>([]);
  const onRequestClose = useEffectEvent(props.onRequestClose);
  const onPresent = useEffectEvent((isFinished: () => boolean) => props.onPresent?.(isFinished));
  const onOpenError = useEffectEvent((error: unknown) => {
    if (props.onOpenError) props.onOpenError(error);
    else
      Dialog.alert(
        gt("Could not open preview"),
        gt("The file could not be loaded. Please try again."),
      );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- presents the native file preview and dismisses it on cleanup
  useEffect(() => {
    let canceled = false;
    let presentation: Promise<void>;
    if (presented.kind === "image") {
      const { images, selectedIndex } = presented;
      delivered.current = images.map((image) => image.uri);
      presentation = NativeControls.presentFiles(
        images.map((image) => image.uri ?? null),
        images.map(
          (image) => image.name ?? m(msg("Preview", { $context: "noun, preview window title" })),
        ),
        selectedIndex,
        images.map((image) => image.sourceIdentifier ?? ""),
        identifier,
      );
    } else {
      const { uri, name, sourceIdentifier } = presented;
      presentation = NativeControls.presentFile(
        uri,
        name ?? m(msg("Preview", { $context: "noun, preview window title" })),
        sourceIdentifier ?? "",
        identifier,
      );
    }
    onPresent(() => NativeControls.isFilePreviewFinished(identifier));
    void presentation
      .catch((error: unknown) => {
        if (!canceled) onOpenError(error);
      })
      .finally(() => {
        if (!canceled) onRequestClose();
      });
    return () => {
      canceled = true;
      void NativeControls.dismissFile(identifier).catch(() => undefined);
    };
  }, [presented, identifier]);

  const attachImage = useEffectEvent((index: number) => {
    if (props.source.kind !== "image") return;
    const image = props.source.images[index];
    if (image) props.source.onAttachImage?.(image);
  });
  const canAttach = props.source.kind === "image" && props.source.onAttachImage !== undefined;
  const attachTitle = canAttach ? gt("Add to chat") : null;
  useEffect(() => {
    if (!NativeControls.setFilePreviewAttachTitle || attachTitle === null) return;
    const subscription = NativeControls.addListener("filePreviewAttach", (event) => {
      if (event.identifier === identifier) attachImage(event.index);
    });
    void NativeControls.setFilePreviewAttachTitle(identifier, attachTitle).catch(() => undefined);
    return () => {
      subscription.remove();
      void NativeControls.setFilePreviewAttachTitle?.(identifier, null).catch(() => undefined);
    };
  }, [attachTitle, identifier]);

  const images = props.source.kind === "image" ? props.source.images : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands image URLs that resolve after opening to the native viewer
  useEffect(() => {
    images?.forEach((image, index) => {
      const uri = nativeUri(image);
      if (uri === undefined || delivered.current[index] === uri) return;
      delivered.current[index] = uri;
      void NativeControls.updateFile(identifier, index, uri).catch(() => undefined);
    });
  }, [images, identifier]);

  return null;
}

export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery Viewer={NativeFilePreview} />;
}
