export interface SentVideoHandoff {
  readonly uri: string;
  readonly draftAttachmentId?: string;
}

const MAX_ENTRIES = 64;
const videos = new Map<string, SentVideoHandoff>();

function remember(key: string, video: SentVideoHandoff) {
  if (!video.uri) return;
  videos.delete(key);
  videos.set(key, video);
  if (videos.size > MAX_ENTRIES) videos.delete(videos.keys().next().value!);
}

export function rememberSentVideo(
  messageId: string,
  index: number,
  video: SentVideoHandoff,
  sessionId?: string,
  hostPath?: string,
): void {
  remember(`message:${messageId}:${index}`, video);
  if (sessionId && hostPath) remember(`host:${sessionId}:${hostPath}`, video);
}

export function sentVideoHandoff(
  messageId: string,
  index: number,
  sessionId?: string,
  hostPath?: string,
): SentVideoHandoff | undefined {
  return (
    videos.get(`message:${messageId}:${index}`) ??
    (sessionId && hostPath ? videos.get(`host:${sessionId}:${hostPath}`) : undefined)
  );
}
