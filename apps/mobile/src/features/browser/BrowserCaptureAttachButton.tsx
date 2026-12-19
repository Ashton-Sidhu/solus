import { useContext, useRef, useState } from "react";
import { useGT } from "gt-react-native";
import type { BrowserRecordingRef, BrowserSnapshotRef } from "@solus/contracts/browser-types";
import { RequestActionButton } from "@solus-mobile/features/threads/RequestActionButton";
import * as Dialog from "../../components/ui/Dialog";
import { attachPreviewItem, PreviewImageAttachment } from "../../components/ui/FilePreviewSession";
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
  const isSnapshot = "elementCount" in props.capture;
  if (props.capture.chat?.sessionId !== props.sessionId || (isSnapshot && !attachImage)) return null;

  async function attach() {
    if (attaching.current) return;
    attaching.current = true;
    setBusy(true);
    try {
      if (isSnapshot) {
        if (!attachImage) return;
        await attachPreviewItem(attachImage, remoteAttachmentImageSource(props.hostId, props.capture.assetId, {
          name: "Screenshot.png",
          mimeType: "image/png",
        }));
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

  return (
    <RequestActionButton
      label={busy ? gt("Attaching…") : gt("Attach to chat")}
      onPress={() => void attach()}
      disabled={busy}
    />
  );
}
