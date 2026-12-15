import { createContext, use, useEffect, useState, type RefObject } from "react";
import { useIsFocused } from "@react-navigation/native";
import { Keyboard, Modal, ScrollView, View, type ViewInstance, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, Mask, Rect } from "react-native-svg";
import { useGT } from "gt-react-native";
import { z } from "zod";
import { tourLayout, type TourRect } from "@solus/client-core/tour-layout";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import type { HostsSummary } from "@solus-mobile/features/workspace/hosts-state";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { solus } from "../../runtime";

type Anchor = RefObject<ViewInstance | null>;
export const ProjectTourAnchor = createContext<Anchor | undefined>(undefined);

const sections = ["home", "draft", "session"] as const;
const seenSections = { key: "workspaceTour", schema: z.array(z.enum(sections)) };

type TourProps = {
  anchor: Anchor;
  section: typeof sections[number];
  topInset?: number;
  sidebar?: boolean;
  onFinish?: () => void;
};

export function SessionListTour(props: {
  anchor: Anchor;
  hosts: HostsSummary;
  visible: boolean;
  searchQuery: string;
  topInset?: number;
  sidebar?: boolean;
}) {
  const workspace = useWorkspaceTabs();
  if (!props.visible || !props.hosts.hasReadyHost || props.hosts.isSessionListPending || props.searchQuery ||
    (workspace && !workspace.isTabActive("threads"))) return null;
  return <WorkspaceTour section="home" anchor={props.anchor} topInset={props.topInset} sidebar={props.sidebar} />;
}

export function WorkspaceTour(props: TourProps) {
  const seen = useDevicePreference(solus.devicePreferences, seenSections) ?? [];
  const focused = useIsFocused();
  if (!focused || seen.includes(props.section) || (props.section !== "home" && !seen.includes("home"))) return null;
  return <TourDialog {...props} key={props.section} />;
}

function TourDialog(props: TourProps) {
  const gt = useGT();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const metrics = useNativeLayoutMetrics();
  const [index, setIndex] = useState(0);
  const [target, setTarget] = useState<TourRect | null>(null);
  const [card, setCard] = useState({ width: 0, height: 0 });
  const steps = {
    home: [
      {
        id: "sessions",
        title: gt("Find your sessions"),
        body: gt("Each conversation is a session. Tap one to continue it, or start a new chat to write your first prompt."),
      },
      {
        id: "complete",
        title: gt("Mark a session done"),
        body: gt("Swipe left on a session and tap Settle. Find it in Settled and choose Un-settle to bring it back."),
      },
      {
        id: "sidebar",
        title: gt("Find your work"),
        body: props.sidebar
          ? gt("The sidebar keeps your sessions in view. Use the tabs to find pull requests, issues and usage.")
          : gt("Use the navigation tabs to switch between conversations, pull requests, issues and usage."),
      },
    ],
    draft: [
      {
        id: "prompt",
        title: gt("Write your prompt"),
        body: gt("Tell the agent what you want to do. For example, “Explain how this project works.” Tap Send to start the session."),
      },
      {
        id: "projects",
        title: gt("Add a project"),
        body: gt("Tap the project name or No project. Choose New project to create one, or Open project to select a folder."),
      },
    ],
    session: [
      {
        id: "context",
        title: gt("Check the session context"),
        body: gt("Open More actions, then Git controls, then More. Session details shows the host and working folder for this session."),
      },
    ],
  }[props.section];
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const project = use(ProjectTourAnchor);
  const anchor = step.id === "projects" ? project : props.anchor;
  const barEdge = metrics?.verticalBarEdge;
  const topInset = props.topInset ?? 0;
  const sidebar = props.sidebar;

  useEffect(() => {
    Keyboard.dismiss();
    let disposed = false;
    const measure = () => {
      anchor?.current?.measureInWindow((left, top, w, h) => {
        if (disposed || !w || !h) return;
        if (step.id === "sidebar") {
          if (sidebar) {
            setTarget({ left: left + 4, top: top + 4, width: w - 8, height: h - 8 });
          } else if (barEdge === "left" || barEdge === "right") {
            setTarget({ left: barEdge === "left" ? 4 : width - 76, top: insets.top, width: 72, height: height - insets.top - insets.bottom });
          } else {
            const barHeight = Math.max(82, metrics?.bottomBarInset ?? 0);
            setTarget({ left: left + 4, top: height - barHeight - insets.bottom, width: w - 8, height: barHeight });
          }
        } else if (step.id === "context") {
          setTarget({ left: left + w - 100, top: Math.max(insets.top, top - 56), width: 96, height: 56 });
        } else if (step.id === "sessions" || step.id === "complete") {
          setTarget({ left: left + 8, top: top + topInset + 4, width: w - 16, height: Math.min(h / 2, step.id === "sessions" ? 240 : 84) });
        } else {
          setTarget({ left: Math.max(3, left - 4), top: top - 4, width: Math.min(w + 8, width - 6), height: h + 8 });
        }
      });
    };
    const frame = requestAnimationFrame(measure);
    const settled = setTimeout(measure, 420);
    const keyboard = Keyboard.addListener("keyboardDidHide", measure);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      keyboard.remove();
    };
  }, [anchor, step.id, width, height, topInset, sidebar, insets.top, insets.bottom, barEdge, metrics?.bottomBarInset]);

  function finish(exit: boolean) {
    const seen = solus.devicePreferences.get(seenSections) ?? [];
    solus.devicePreferences.set(seenSections, exit ? [...sections] : [...seen, props.section]);
    props.onFinish?.();
  }

  function move(delta: 1 | -1) {
    if (last && delta > 0) return finish(false);
    setTarget(null);
    setIndex(index + delta);
  }

  const bounds = {
    left: insets.left + 12,
    top: insets.top + 12,
    width: width - insets.left - insets.right - 24,
    height: height - insets.top - insets.bottom - 24,
  };
  const { spot, card: position } = tourLayout(bounds, target, card);

  return (
    <Modal transparent visible statusBarTranslucent navigationBarTranslucent onRequestClose={() => finish(true)}>
      <View className="flex-1" accessibilityViewIsModal onAccessibilityEscape={() => finish(true)}>
        <Svg width={width} height={height} pointerEvents="none">
          <Defs>
            <Mask id="spotlight">
              <Rect width={width} height={height} fill="white" />
              {spot ? <Rect x={spot.left} y={spot.top} width={spot.width} height={spot.height} rx={12} fill="black" /> : null}
            </Mask>
          </Defs>
          <Rect width={width} height={height} fill="rgba(0,0,0,0.62)" mask="url(#spotlight)" />
          {spot ? <Rect x={spot.left} y={spot.top} width={spot.width} height={spot.height} rx={12} stroke="white" strokeWidth={2} fill="none" /> : null}
        </Svg>
        {step.id === "complete" && spot && spot.width > 160 ? (
          <View className="absolute flex-row items-center justify-between rounded-xl bg-grouped-card pl-4" style={spot}>
            <AppText className="shrink" numberOfLines={1}>{gt("Example session")}</AppText>
            <View className="h-full justify-center rounded-r-xl bg-primary px-4">
              <AppText className="font-t3-medium text-primary-foreground">{gt("Settle")}</AppText>
            </View>
          </View>
        ) : null}
        <ScrollView
          className="absolute rounded-3xl bg-grouped-card"
          contentContainerClassName="p-4"
          style={{ ...position, width: Math.min(360, bounds.width), maxHeight: bounds.height, opacity: card.height ? 1 : 0 }}
          onLayout={({ nativeEvent: { layout } }) => setCard({ width: layout.width, height: layout.height })}
        >
          <View className="flex-row items-center justify-between">
            <AppText className="text-sm text-foreground-muted">
              {gt("Step {current} of {total}", { current: index + 1, total: steps.length })}
            </AppText>
            <Button label={gt("Exit tour")} onPress={() => finish(true)} tone="text" size="compact" />
          </View>
          <View accessible accessibilityLiveRegion="polite" className="gap-2 pb-5">
            <AppText accessibilityRole="header" className="font-t3-medium text-xl">{step.title}</AppText>
            <AppText className="text-base text-foreground-muted">{step.body}</AppText>
          </View>
          <View className="flex-row flex-wrap items-center justify-end gap-1">
            {!last ? <Button label={gt("Skip step")} onPress={() => move(1)} tone="text" size="compact" /> : null}
            {index > 0 ? <Button label={gt("Back")} onPress={() => move(-1)} tone="text" size="compact" /> : null}
            <Button label={last ? gt("Done") : gt("Next")} onPress={() => move(1)} tone="primary" size="compact" />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
