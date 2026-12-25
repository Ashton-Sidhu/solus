import { useRef, useState } from "react";
import { Modal, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useGT } from "gt-react-native";
import type { BrowserRecordingRef } from "@solus/contracts/browser-types";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { usePreviewPresentation } from "../../lib/previewPresentation";
import type { MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import { ThreadMarkdownVideo } from "../threads/ThreadMarkdownVideo";
import { attachBrowserCapture } from "./capture-attachment";

export function BrowserRecordingCard(props: {
  hostId: string;
  sessionId: string;
  recording: BrowserRecordingRef;
  mayDrive: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const attaching = useRef(false);
  const { hostId, sessionId, recording } = props;
  const canAttach = props.mayDrive && recording.chat?.sessionId === sessionId;
  const source: MediaVideoPreviewSource = {
    type: "media",
    environmentId: hostId,
    name: recording.title || "Browser recording",
    mimeType: "video/mp4",
    resource: { _tag: "attachment", attachmentId: recording.assetId },
  };
  const close = () => setOpen(false);
  usePreviewPresentation(open ? recording.assetId : null, close);

  async function attach() {
    if (!canAttach || attaching.current) return;
    attaching.current = true;
    setBusy(true);
    try {
      await attachBrowserCapture(hostId, sessionId, recording);
      close();
    } catch (error) {
      Dialog.alert(gt("Could not attach the capture"), error instanceof Error ? error.message : String(error));
    } finally {
      attaching.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <ThreadMarkdownVideo source={source} onOpen={() => setOpen(true)} />
      {open && (
        <Modal animationType="fade" presentationStyle="fullScreen" onRequestClose={close}>
          <SafeAreaView style={{ flex: 1, backgroundColor: "black" }}>
            <View className="flex-row items-center gap-3 px-4 py-2">
              <IconButton icon="xmark" variant="tonal" accessibilityLabel={gt("Close video")} onPress={close} />
              <AppText className="flex-1 font-t3-medium text-white" numberOfLines={1}>
                {source.name}
              </AppText>
            </View>
            <ThreadMarkdownVideo source={source} expanded />
            {canAttach && (
              <View className="h-16 justify-center px-4">
                {busy ? (
                  <AppActivityIndicator color="#ffffff" accessibilityLabel={gt("Attaching…")} />
                ) : (
                  <IconButton icon="plus.bubble" variant="tonal" accessibilityLabel={gt("Attach to chat")} onPress={attach} />
                )}
              </View>
            )}
          </SafeAreaView>
        </Modal>
      )}
    </>
  );
}
