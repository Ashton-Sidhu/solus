import { useContext, useEffect, useState } from "react";
import { MediaVideoPlayer } from "../components/MediaVideoPlayer";
import { ThreadMediaVisibleContext } from "../features/threads/ThreadMarkdownVideo";
import type { UploadVideo } from "./upload-images";

export function MessageVideo({ attachment, thumbnailKey, onPlaybackStart }: {
  attachment: UploadVideo;
  thumbnailKey: string;
  onPlaybackStart: () => void;
}) {
  const visible = useContext(ThreadMediaVisibleContext);
  const preview = attachment.videoPreview;
  const directUri = "uri" in preview ? preview.uri : undefined;
  const resolveKey = preview.path ?? attachment.id;
  const resolveUrl = preview.resolveUrl;
  const [resolved, setResolved] = useState<{ key: string; uri: string | null } | null>(null);
  useEffect(() => {
    if (directUri || !visible || !resolveUrl) return;
    if (resolved?.key === resolveKey && resolved.uri !== null) return;
    let active = true;
    void resolveUrl().then(
      (uri) => { if (active) setResolved({ key: resolveKey, uri }); },
      () => { if (active) setResolved({ key: resolveKey, uri: null }); },
    );
    return () => { active = false; };
  }, [directUri, visible, resolveKey, resolveUrl, resolved]);

  const result = resolved?.key === resolveKey ? resolved : null;
  const uri = directUri ?? result?.uri ?? null;
  return <MediaVideoPlayer
    name={attachment.name}
    uri={uri}
    resolvePlaybackUri={directUri ? undefined : resolveUrl ? () => resolveUrl(true) : undefined}
    thumbnailKey={thumbnailKey}
    visible={visible}
    thumbnailVisible={visible || directUri !== undefined}
    unavailable={!directUri && result !== null && !result.uri}
    onPlaybackStart={onPlaybackStart}
    borderRadius={20}
  />;
}
