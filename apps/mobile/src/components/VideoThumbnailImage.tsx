import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import { Atom, AsyncResult } from "effect/reactivity";
import { Image } from "expo-image";
import { useIsFocused } from "@react-navigation/native";
import type { VideoThumbnail } from "expo-video";
import { useState } from "react";
import { Platform, StyleSheet } from "react-native";

import type { DraftComposerFileAttachment } from "../lib/composerImages";
import { loadLocalAttachmentPreview } from "../lib/localAttachmentPreview";
import { cachedVideoThumbnail, loadVideoThumbnail } from "../lib/videoThumbnails";

class VideoThumbnailTarget implements Equal.Equal {
  constructor(
    readonly cacheKey: string,
    readonly source: string | DraftComposerFileAttachment,
  ) {}

  private sourceKey(): string {
    return typeof this.source === "string"
      ? `uri:${this.source}`
      : `draft:${this.source.id}:${this.source.fileUri ?? ""}`;
  }

  [Equal.symbol](that: unknown): boolean {
    return (
      that instanceof VideoThumbnailTarget &&
      that.cacheKey === this.cacheKey &&
      that.sourceKey() === this.sourceKey()
    );
  }

  [Hash.symbol](): number {
    return Hash.string(`${this.cacheKey}\u0000${this.sourceKey()}`);
  }
}

const videoThumbnailAtom = Atom.family((target: VideoThumbnailTarget) =>
  Atom.make(
    Effect.promise((signal) =>
      loadVideoThumbnail(
        target.cacheKey,
        async (sourceSignal) =>
          typeof target.source === "string"
            ? { uri: target.source, dispose: () => undefined }
            : loadLocalAttachmentPreview(target.source, sourceSignal),
        signal,
      ),
    ),
  ).pipe(Atom.withLabel(`video-thumbnail:${target.cacheKey}`)),
);

const noVideoThumbnail = Atom.make(AsyncResult.initial<VideoThumbnail | null>()).pipe(
  Atom.withLabel("video-thumbnail:none"),
);

export function VideoThumbnailImage(props: {
  readonly cacheKey: string;
  readonly source: string | DraftComposerFileAttachment | null;
  readonly contentFit?: "cover" | "contain";
}) {
  const { cacheKey, source } = props;
  const isFocused = useIsFocused();
  const loaded = useAtomValue(
    source && isFocused ? videoThumbnailAtom(new VideoThumbnailTarget(cacheKey, source)) : noVideoThumbnail,
  );
  const thumbnail =
    (loaded._tag === "Success" ? loaded.value : null) ?? cachedVideoThumbnail(cacheKey);

  const [laidOut, setLaidOut] = useState(Platform.OS === "android");
  return (
    <Image
      onLayout={() => {
        if (!laidOut) setLaidOut(true);
      }}
      source={laidOut ? thumbnail : null}
      style={StyleSheet.absoluteFill}
      contentFit={props.contentFit ?? "cover"}
      recyclingKey={cacheKey}
      accessible={false}
    />
  );
}
