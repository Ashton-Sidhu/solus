import { useContext, useRef, useState } from "react";
import { View } from "react-native";
import { useGT } from "gt-react-native";
import type { BrowserRecordingRef, BrowserSnapshotRef } from "@solus/contracts/browser-types";
import { RequestActionButton } from "@solus-mobile/features/threads/RequestActionButton";
import * as Dialog from "../../components/ui/Dialog";
import { AnnotatePreview, attachPreviewItem, PreviewImageAttachment } from "../../components/ui/FilePreviewSession";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { remoteAttachmentImageSource } from "../../lib/filePreviewGallery";
import { attachBrowserCapture } from "./capture-attachment";

export function BrowserCaptureAttachButton(props: {
  hostId: string;
  sessionId: string;
  capture: BrowserSnapshotRef | BrowserRecordingRef;
}) {
  const gt = useGT();
  const attachImage = useContext(PreviewImageAttachment);
  const attaching = useRef(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [compact, setCompact] = useState(true);
  if (props.capture.chat?.sessionId !== props.sessionId) return null;
  const image = "elementCount" in props.capture
    ? remoteAttachmentImageSource(props.hostId, props.capture.assetId, {
        name: "Screenshot.png",
        mimeType: "image/png",
      })
    : null;

  async function attach() {
    if (attaching.current) return;
    attaching.current = true;
    setBusy(true);
    try {
      if (image) {
        if (!attachImage) return;
        await attachPreviewItem(attachImage, image);
      } else {
        await attachBrowserCapture(props.hostId, props.sessionId, props.capture);
      }
    } catch (error) {
      Dialog.alert(gt("Could not attach the capture"), error instanceof Error ? error.message : String(error));
    } finally {
      attaching.current = false;
      setBusy(false);
    }
  }

  const label = busy ? gt("Attaching…") : gt("Attach to chat");
  if (!image) return <RequestActionButton label={label} onPress={attach} disabled={busy} />;
  if (!attachImage) return null;
  const annotate = () => setEditing(true);
  const annotateLabel = gt("Annotate");
  return (
    <View
      className="flex-row items-center justify-center gap-2"
      onLayout={({ nativeEvent }) => setCompact(nativeEvent.layout.width < 300)}
    >
      {compact ? (
        <>
          <IconButton icon="plus.bubble" variant="primary" accessibilityLabel={label} onPress={attach} disabled={busy} />
          <IconButton icon="pencil" variant="tonal" accessibilityLabel={annotateLabel} onPress={annotate} disabled={busy} />
        </>
      ) : (
        <>
          <View className="flex-1">
            <Button fullWidth tone="primary" label={label} loading={busy} onPress={attach} />
          </View>
          <View className="flex-1">
            <Button fullWidth label={annotateLabel} onPress={annotate} disabled={busy} />
          </View>
        </>
      )}
      {editing && <AnnotatePreview item={image} attach={attachImage} onClose={() => setEditing(false)} />}
    </View>
  );
}
