import { useRef, useState } from "react";
import { useGT } from "gt-react-native";
import type { BrowserCaptureChatRef } from "@solus/contracts/browser-types";
import { RequestActionButton } from "@solus-mobile/features/threads/RequestActionButton";
import * as Dialog from "../../components/ui/Dialog";
import { attachBrowserCapture } from "./capture-attachment";

export function BrowserCaptureAttachButton(props: {
  hostId: string;
  sessionId: string;
  capture: { assetId: string; chat?: BrowserCaptureChatRef };
}) {
  const gt = useGT();
  const attaching = useRef(false);
  const [busy, setBusy] = useState(false);
  if (props.capture.chat?.sessionId !== props.sessionId) return null;

  async function attach() {
    if (attaching.current) return;
    attaching.current = true;
    setBusy(true);
    try {
      await attachBrowserCapture(props.hostId, props.sessionId, props.capture);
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
