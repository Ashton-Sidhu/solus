import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { Animated, Platform, Pressable, View } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useDeadlinePassed } from "../../lib/clock";
import { useListened } from "@solus-mobile/app/app-context";
import { hostsState } from "../layout/workspace/host-stores";
import {
  workspaceConnectionStatusPresentation,
  type WorkspaceConnectionStatusPresentation,
} from "./workspace-connection-status";

const STATUS_SHOW_DELAY_MS = 800;
const FADE_IN_MS = 220;
const FADE_OUT_MS = 160;

type ConnectionStatus = WorkspaceConnectionStatusPresentation & {
  readonly visible: boolean;
};

const ConnectionStatusContext = createContext<ConnectionStatus | null>(null);

export function WorkspaceConnectionStatusProvider(props: { readonly children: ReactNode }) {
  const summary = useListened(hostsState.changes, hostsState.summary);
  const m = useMessages();
  const presentation = workspaceConnectionStatusPresentation(summary, m);
  const hasStatus = presentation !== null;
  const [statusSince, setStatusSince] = useState<number | null>(() => (hasStatus ? Date.now() : null));
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [lastShown, setLastShown] = useState<WorkspaceConnectionStatusPresentation | null>(null);

  useEffect(() => {
    if (hasStatus) {
      setDismissedAt(null);
      setStatusSince((current) => current ?? Date.now());
    } else {
      setStatusSince(null);
      setDismissedAt((current) => (lastShown !== null ? (current ?? Date.now()) : null));
    }
  }, [hasStatus, lastShown]);

  const since = hasStatus ? statusSince : null;
  const fadeStarted = useDeadlinePassed(since === null ? null : since + STATUS_SHOW_DELAY_MS);
  const fadeOutDone = useDeadlinePassed(dismissedAt === null ? null : dismissedAt + FADE_OUT_MS);

  const activePresentation = hasStatus && fadeStarted ? presentation : null;
  const activeLabel = activePresentation?.label;
  const activeShowsProgress = activePresentation?.showsProgress;
  useEffect(() => {
    if (activeLabel !== undefined && activeShowsProgress !== undefined) {
      setLastShown({ label: activeLabel, showsProgress: activeShowsProgress });
    } else if (fadeOutDone) {
      setLastShown(null);
      setDismissedAt(null);
    }
  }, [activeLabel, activeShowsProgress, fadeOutDone]);

  const status: ConnectionStatus | null = activePresentation
    ? { ...activePresentation, visible: true }
    : lastShown !== null && !fadeOutDone
      ? { ...lastShown, visible: false }
      : null;
  return <ConnectionStatusContext value={status}>{props.children}</ConnectionStatusContext>;
}

function StatusFadeIn(props: {
  readonly children: ReactNode;
  readonly visible: boolean;
  readonly grow?: boolean;
  readonly maxWidth?: number;
}) {
  const { visible } = props;
  const [opacity] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(opacity, {
      duration: visible ? FADE_IN_MS : FADE_OUT_MS,
      toValue: visible ? 1 : 0,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [visible, opacity]);

  return (
    <Animated.View
      style={[
        {
          alignItems: "center",
          flexDirection: "row",
          maxWidth: props.maxWidth,
          opacity,
        },
        props.grow ? { flex: 1, minWidth: 0 } : null,
      ]}
    >
      {props.children}
    </Animated.View>
  );
}

export function WorkspaceConnectionTitle(props: {
  readonly brand: ReactNode;
  readonly onPress?: () => void;
  readonly grow?: boolean;
  readonly size?: "navbar" | "pageTitle";
  readonly statusOffset?: number;
  readonly maxWidth?: number;
}) {
  const status = use(ConnectionStatusContext);
  const gt = useGT();
  const size = props.size ?? "navbar";
  const { scale } = useAndroidControlSizing();

  if (status === null) {
    return props.grow ? (
      <View style={{ alignItems: "center", flex: 1, flexDirection: "row", minWidth: 0 }}>
        {props.brand}
      </View>
    ) : (
      <>{props.brand}</>
    );
  }

  return (
    <StatusFadeIn visible={status.visible} grow={props.grow} maxWidth={props.maxWidth}>
      <Pressable
        accessibilityHint={gt("Opens environment settings")}
        accessibilityLabel={status.label}
        accessibilityRole="button"
        disabled={props.onPress === undefined}
        hitSlop={8}
        onPress={props.onPress}
        className="flex-row items-center gap-2"
        style={[
          { flexShrink: 1, marginLeft: props.statusOffset ?? 0 },
          Platform.OS === "android" && { gap: 7 * scale },
        ]}
      >
        {status.showsProgress ? (
          <AppActivityIndicator
            colorClassName={"accent-icon-muted"}
            size={Platform.OS === "android" ? Math.round(20 * scale) : "small"}
          />
        ) : (
          <SymbolView
            name="wifi.slash"
            size={Math.round((size === "pageTitle" ? 17 : 15) * scale)}
            tintColorClassName={"accent-icon-muted"}
            type="monochrome"
          />
        )}
        <Text
          className="font-t3-bold text-foreground-muted"
          numberOfLines={1}
          style={{ flexShrink: 1, fontSize: (size === "pageTitle" ? 20 : 16) * scale }}
        >
          {status.label}
        </Text>
      </Pressable>
    </StatusFadeIn>
  );
}
