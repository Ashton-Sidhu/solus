import { Image } from "expo-image";
import { useIsFocused } from "@react-navigation/native";
import type { VideoThumbnail } from "expo-video";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, StyleSheet } from "react-native";

import type { DraftComposerFileAttachment } from "../lib/composerImages";
import { loadLocalAttachmentPreview } from "../lib/localAttachmentPreview";
import { cachedVideoThumbnail, loadVideoThumbnail } from "../lib/videoThumbnails";

type ThumbnailSource = string | DraftComposerFileAttachment;

interface ThumbnailLoad {
  readonly promise: Promise<VideoThumbnail | null>;
  readonly controller: AbortController;
  users: number;
}

const thumbnailLoads = new Map<string, ThumbnailLoad>();

function thumbnailTargetKey(cacheKey: string, source: ThumbnailSource): string {
  const sourceKey =
    typeof source === "string" ? `uri:${source}` : `draft:${source.id}:${source.fileUri ?? ""}`;
  return `${cacheKey}\u0000${sourceKey}`;
}

function retainVideoThumbnail(targetKey: string, cacheKey: string, source: ThumbnailSource) {
  let load = thumbnailLoads.get(targetKey);
  if (!load) {
    const controller = new AbortController();
    load = {
      controller,
      users: 0,
      promise: loadVideoThumbnail(
        cacheKey,
        async (sourceSignal) =>
          typeof source === "string"
            ? { uri: source, dispose: () => undefined }
            : loadLocalAttachmentPreview(source, sourceSignal),
        controller.signal,
      ),
    };
    thumbnailLoads.set(targetKey, load);
  }
  const retained = load;
  retained.users += 1;
  return {
    promise: retained.promise,
    release: () => {
      retained.users -= 1;
      if (retained.users > 0) return;
      retained.controller.abort();
      if (thumbnailLoads.get(targetKey) === retained) thumbnailLoads.delete(targetKey);
    },
  };
}

export function VideoThumbnailImage(props: {
  readonly cacheKey: string;
  readonly source: string | DraftComposerFileAttachment | null;
  readonly contentFit?: "cover" | "contain";
}) {
  const { cacheKey, source } = props;
  const isFocused = useIsFocused();
  const targetKey = source && isFocused ? thumbnailTargetKey(cacheKey, source) : null;
  const [loaded, setLoaded] = useState<{
    readonly targetKey: string;
    readonly thumbnail: VideoThumbnail | null;
  } | null>(null);
  const retain = useEffectEvent((key: string) =>
    source ? retainVideoThumbnail(key, cacheKey, source) : null,
  );
  useEffect(() => {
    if (targetKey === null) return;
    const retained = retain(targetKey);
    if (retained === null) return;
    let active = true;
    void retained.promise.then((thumbnail) => {
      if (active) setLoaded({ targetKey, thumbnail });
    });
    return () => {
      active = false;
      retained.release();
    };
  }, [targetKey]);
  const thumbnail =
    (loaded?.targetKey === targetKey ? loaded.thumbnail : null) ?? cachedVideoThumbnail(cacheKey);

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
