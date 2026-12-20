import { useRef, useState } from "react";
import { useGT } from "gt-react-native";
import type { BrowserRecordingRef } from "@solus/contracts/browser-types";
import { RequestActionButton } from "@solus-mobile/features/threads/RequestActionButton";
import * as Dialog from "../../components/ui/Dialog";
import { attachBrowserCapture } from "./capture-attachment";

export function BrowserCaptureAttachButton(props: {
  hostId: string;
  sessionId: string;
  capture: BrowserRecordingRef;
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

  const label = busy ? gt("Attaching…") : gt("Attach to chat");
  return <RequestActionButton label={label} onPress={attach} disabled={busy} />;
}
