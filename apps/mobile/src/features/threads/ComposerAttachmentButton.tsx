import type { ComposerMediaSource } from "../../lib/composerMediaLibrary";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";

const ATTACHMENT_MENU_ACTIONS: MenuAction[] = [
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "library", title: msg("Photo Library"), image: "photo" },
  { id: "files", title: msg("Choose Files"), image: "folder" },
];

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly icon?: "plus" | "paperclip";
  readonly size?: "regular" | "large";
  readonly supportsFiles: boolean;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles: () => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const [isPicking, setIsPicking] = useState(false);
  const pick = async (source: ComposerMediaSource | "files") => {
    setIsPicking(true);
    try {
      if (source === "files") await props.onPickFiles();
      else await props.onPickMedia(source);
    } finally {
      setIsPicking(false);
    }
  };

  if (isPicking) {
    return (
      <AppActivityIndicator
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={gt("Preparing attachments")}
        accessibilityState={{ busy: true }}
        style={{ width: 44, height: 44 }}
      />
    );
  }

  const button = (
    <Pressable
      accessibilityLabel={gt("Add attachment")}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
      onPress={props.supportsFiles ? undefined : () => void pick("library")}
    >
      <SymbolView
        name={props.icon ?? "plus"}
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  if (props.disabled || !props.supportsFiles) {
    return button;
  }

  return (
    <Menu
      accessible
      accessibilityLabel={gt("Add attachment")}
      accessibilityRole="button"
      actions={ATTACHMENT_MENU_ACTIONS.map((action) => ({ ...action, title: m(action.title) }))}
      onPressAction={({ nativeEvent: { event } }) => {
        if (event === "library" || event === "camera" || event === "files") void pick(event);
      }}
    >
      {button}
    </Menu>
  );
}
