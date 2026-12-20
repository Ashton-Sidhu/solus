import { createContext, use, useEffect, useState, type RefObject } from "react";
import { useIsFocused } from "@react-navigation/native";
import { Keyboard, Modal, Platform, Pressable, ScrollView, View, type ViewInstance, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";
import Svg, { Defs, Mask, Rect } from "react-native-svg";
import { useGT } from "gt-react-native";
import { z } from "zod";
import { tourLayout, type TourRect } from "@solus/client-core/tour-layout";
import { useListened } from "@solus-mobile/app/app-context";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { useAndroidFloatingTabs, useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useToolbarLayout } from "../../components/ui/useToolbarLayout";
import { isDuoDevice } from "../../lib/device-type";
import { IOS_NAV_BAR_HEIGHT } from "../../lib/layoutMetrics";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { useDeviceType, useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import type { HostsSummary } from "@solus-mobile/features/workspace/hosts-state";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { solus } from "../../runtime";

type Anchor = RefObject<ViewInstance | null>;
export const PromptTourAnchor = createContext<Anchor | undefined>(undefined);
export const ProjectTourAnchor = createContext<Anchor | undefined>(undefined);

const sections = ["home", "draft", "session"] as const;
const onboardingCompleted = { key: "onboardingCompleted", schema: z.boolean() };
const seenSections = { key: "workspaceTour", schema: z.array(z.enum(sections)) };

type TourProps = {
  anchor: Anchor;
  section: typeof sections[number];
  topInset?: number;
  sidebar?: boolean;
  emptyList?: boolean;
  withoutProject?: boolean;
  canOpenFiles?: boolean;
  onFinish?: () => void;
};

export function SessionListTour(props: {
  anchor: Anchor;
  hosts: HostsSummary;
  visible: boolean;
  searchQuery: string;
  topInset?: number;
  sidebar?: boolean;
  emptyList?: boolean;
}) {
  const workspace = useWorkspaceTabs();
  if (!props.visible || !props.hosts.hasReadyHost || props.hosts.isSessionListPending || props.searchQuery ||
    (workspace && !workspace.isTabActive("threads"))) return null;
  return <WorkspaceTour section="home" emptyList={props.emptyList} anchor={props.anchor} topInset={props.topInset} sidebar={props.sidebar} />;
}

export function WorkspaceTour(props: TourProps) {
  const completed = useDevicePreference(solus.devicePreferences, onboardingCompleted);
  const seen = useDevicePreference(solus.devicePreferences, seenSections) ?? [];
  const focused = useIsFocused();
  if (completed || !focused || seen.includes(props.section) || (props.section !== "home" && !seen.includes("home"))) return null;
  return <TourDialog {...props} key={props.section} />;
}

function tourSteps(props: TourProps, gt: ReturnType<typeof useGT>, signedIn: boolean) {
  if (props.section === "home") return [
    {
      id: "sessions",
      title: gt("Find and finish sessions"),
      body: gt("Tap a session to continue. Swipe left and tap Settle to mark it done. Find it again in Settled."),
    },
    {
      id: "sidebar",
      title: gt("Find your work"),
      body: props.sidebar
        ? gt("Your sessions stay in the sidebar. Use the tabs for pull requests, issues and usage.")
        : gt("Use the tabs to find your sessions, pull requests, issues and usage."),
    },
    {
      id: "settings",
      title: gt("Settings and Solus Cloud"),
      body: signedIn
        ? gt("Tap the gear to change your settings. Choose Solus Cloud to manage your account.")
        : gt("Tap the gear to change your settings. Choose Solus Cloud to sign in."),
    },
  ];
  if (props.section === "draft") return [
    {
      id: "prompt",
      title: props.withoutProject ? gt("Start a chat") : gt("Start with a question"),
      body: props.withoutProject
        ? gt("You can chat without a project. Type a question and tap Send. Try “Help me plan my week.”")
        : gt("Type a prompt here and tap Send. Try “How does this project work?”"),
    },
    {
      id: "projects",
      title: props.withoutProject ? gt("Add a project later") : gt("Add a project"),
      body: props.withoutProject
        ? gt("Tap No project when you want to create a project or open a folder.")
        : gt("Tap the project name. Choose New project, Open project or Switch to chat."),
    },
  ];
  const browser = {
    id: "browser",
    title: gt("Open the browser"),
    body: gt("Tap More actions, then Browser. Enter a web address or choose an open tab."),
  };
  if (props.withoutProject) return [browser];
  return [
    {
      id: "context",
      title: gt("Your session at a glance"),
      body: gt("Tap More actions, then Git controls, then More. Look under Session details for the host and folder."),
    },
    ...(props.canOpenFiles ? [{
      id: "files",
      title: gt("Browse project files"),
      body: gt("Tap the folder to browse your project. Tap a file to open it."),
    }] : []),
    browser,
  ];
}

function sessionActionIndex(step: string, canOpenFiles: boolean, grouped: boolean) {
  // Count from the trailing edge. Continue sits between the folder and More actions.
  if (Platform.OS === "android") return step === "files" ? 2 : 0;
  if (grouped || step === "files") return 0;
  return canOpenFiles ? 2 : 1;
}

function TourDialog(props: TourProps) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const metrics = useNativeLayoutMetrics();
  const [selectedIndex, setIndex] = useState(0);
  const [target, setTarget] = useState<TourRect | null>();
  const [cardHeight, setCardHeight] = useState(0);
  const signedIn = useListened(solus.account.changes, () => solus.account.isSignedIn);
  const steps = tourSteps(props, gt, signedIn);
  const index = Math.min(selectedIndex, steps.length - 1);
  const step = steps[index]!;
  const last = index === steps.length - 1;
  const project = use(ProjectTourAnchor);
  const anchor = step.id === "projects" ? project : props.anchor;
  const example = step.id === "sessions" && props.emptyList === true;
  const topInset = props.topInset ?? 0;
  const sidebar = props.sidebar;
  const floatingTabs = useAndroidFloatingTabs();
  const barEdge = sidebar && Platform.OS === "android" && !floatingTabs ? "left" : metrics?.verticalBarEdge;
  const toolbar = useToolbarLayout();
  const { buttonSize } = useAndroidControlSizing();
  const grouped = isDuoDevice(useDeviceType());
  // The iOS column safe area includes the navigation bar. The modal covers the whole window.
  const windowTop = metrics?.safeArea.top ?? insets.top;
  const headerTop = Platform.OS === "ios" ? windowTop : toolbar.paddingTop;
  const headerHeight = Platform.OS === "ios" ? IOS_NAV_BAR_HEIGHT : toolbar.height;

  useEffect(() => {
    Keyboard.dismiss();
    let disposed = false;
    const measure = () => {
      anchor?.current?.measureInWindow((left, top, w, h) => {
        if (disposed || !w || !h) return;
        if (step.id === "sidebar" || step.id === "settings") {
          const settings = step.id === "settings";
          if (sidebar && !settings) {
            setTarget({ left: left + 4, top: top + 4, width: w - 8, height: h - 8 });
          } else if (sidebar && Platform.OS === "ios") {
            setTarget({ left: left + w - 68, top: headerTop, width: 64, height: headerHeight });
          } else if (barEdge === "left" || barEdge === "right") {
            setTarget({ left: barEdge === "left" ? 4 : width - 76, top: insets.top, width: 72, height: height - insets.top - insets.bottom });
          } else {
            const barHeight = Math.max(82, metrics?.bottomBarInset ?? 0);
            const start = settings ? w / 2 : 4;
            setTarget({ left: left + start, top: height - barHeight - insets.bottom, width: w - start - 4, height: barHeight });
          }
        } else if (props.section === "session") {
          const slot = sessionActionIndex(step.id, !!props.canOpenFiles, grouped);
          const size = Platform.OS === "android" ? buttonSize : NATIVE_LIQUID_GLASS_SUPPORTED ? 54 : IOS_NAV_BAR_HEIGHT;
          const end = Platform.OS === "android" ? 4 : 18;
          setTarget({ left: left + w - end - (slot + 1) * size, top: headerTop, width: size, height: headerHeight });
        } else if (step.id === "sessions") {
          setTarget({ left: left + 8, top: top + topInset + 4, width: w - 16, height: Math.min(h / 2, example ? 76 : 240) });
        } else {
          setTarget({ left: Math.max(3, left - 4), top: top - 4, width: Math.min(w + 8, width - 6), height: h + 8 });
        }
      });
    };
    const frame = requestAnimationFrame(measure);
    const settled = setTimeout(() => {
      setTarget((current) => current ?? null);
      measure();
    }, 420);
    const keyboard = Keyboard.addListener("keyboardDidHide", measure);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      keyboard.remove();
    };
  }, [
    anchor, props.section, props.canOpenFiles, step.id, example, width, height, topInset, sidebar,
    insets.top, insets.bottom, barEdge, metrics?.bottomBarInset, headerTop, headerHeight, grouped, buttonSize,
  ]);

  function finish(exit: boolean) {
    const seen = solus.devicePreferences.get(seenSections) ?? [];
    if (exit || sections.every((section) => section === props.section || seen.includes(section))) {
      solus.devicePreferences.set(onboardingCompleted, true);
      solus.devicePreferences.set(seenSections, undefined);
    } else {
      solus.devicePreferences.set(seenSections, [...seen, props.section]);
    }
    props.onFinish?.();
  }

  function move(delta: 1 | -1) {
    if (last && delta > 0) return finish(false);
    setTarget(undefined);
    setIndex(index + delta);
  }

  const bounds = {
    left: insets.left + 12,
    top: windowTop + 12,
    width: width - insets.left - insets.right - 24,
    height: height - windowTop - insets.bottom - 24,
  };
  const card = { width: Math.min(344, bounds.width), height: cardHeight };
  const { spot, card: position, pointer } = tourLayout(bounds, target ?? null, card);

  return (
    <Modal transparent visible statusBarTranslucent navigationBarTranslucent onRequestClose={() => finish(true)}>
      <View className="flex-1" accessibilityViewIsModal onAccessibilityEscape={() => finish(true)}>
        <TourSpotlight spot={spot} example={example} />
        {target !== undefined ? (
          <Animated.View
            key={step.id}
            entering={reduceMotion ? undefined : FadeIn.duration(180)}
            className="absolute rounded-3xl bg-grouped-card shadow-lg"
            style={{ ...position, width: card.width, maxHeight: bounds.height, opacity: cardHeight ? 1 : 0 }}
            onLayout={({ nativeEvent }) => setCardHeight(nativeEvent.layout.height)}
          >
            {pointer ? (
              <View
                className="absolute size-3.5 rotate-45 rounded-sm bg-grouped-card"
                style={{ left: pointer.left - 7, top: pointer.top - 7 }}
              />
            ) : null}
            <ScrollView contentContainerClassName="px-5 pt-3 pb-4">
              <View className="flex-row items-center justify-between">
                <View className="flex-row gap-1">
                  {steps.map((item, i) => (
                    <View key={item.id} className={i <= index ? "h-1 w-4 rounded-full bg-primary" : "h-1 w-4 rounded-full bg-foreground/10"} />
                  ))}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Exit tour")}
                  onPress={() => finish(true)}
                  className="-mr-3 size-11 items-center justify-center active:opacity-60"
                >
                  <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground-muted" />
                </Pressable>
              </View>
              <View className="gap-1.5 pb-4">
                <AppText
                  accessibilityLiveRegion="polite"
                  accessibilityRole="header"
                  accessibilityLabel={gt("Step {current} of {total}. {title}", { current: index + 1, total: steps.length, title: step.title })}
                  className="font-t3-medium text-xl"
                >{step.title}</AppText>
                <AppText className="text-base text-foreground-muted">{step.body}</AppText>
              </View>
              <View className="flex-row flex-wrap items-center justify-end gap-1">
                {!last ? (
                  <Pressable accessibilityRole="button" onPress={() => move(1)} className="mr-auto min-h-11 justify-center active:opacity-60">
                    <AppText className="font-t3-medium text-foreground-muted">{gt("Skip step")}</AppText>
                  </Pressable>
                ) : null}
                {index > 0 ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={gt("Back")} onPress={() => move(-1)} className="size-11 items-center justify-center active:opacity-60">
                    <SymbolView name="chevron.left" size={16} tintColorClassName="accent-foreground" />
                  </Pressable>
                ) : null}
                <Button label={last ? gt("Done") : gt("Next")} onPress={() => move(1)} tone="primary" />
              </View>
            </ScrollView>
          </Animated.View>
        ) : null}
      </View>
    </Modal>
  );
}

function TourSpotlight({ spot, example }: {
  spot: TourRect | null;
  example: boolean;
}) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const { themeAppearance } = useAppearancePreferences();
  const { width, height } = useWindowDimensions();
  return (
    <>
      <Svg width={width} height={height} pointerEvents="none">
        <Defs>
          <Mask id="spotlight">
            <Rect width={width} height={height} fill="white" />
            {spot ? <Rect x={spot.left} y={spot.top} width={spot.width} height={spot.height} rx={12} fill="black" /> : null}
          </Mask>
        </Defs>
        <Rect width={width} height={height} fill={themeAppearance === "dark" ? "rgba(0,0,0,0.58)" : "rgba(18,17,16,0.46)"} mask="url(#spotlight)" />
        {spot ? <Rect x={spot.left} y={spot.top} width={spot.width} height={spot.height} rx={12} stroke="rgba(255,255,255,0.75)" strokeWidth={1.5} fill="none" /> : null}
      </Svg>
      {example && spot && spot.width > 160 ? (
        <View className="absolute flex-row items-center overflow-hidden rounded-xl bg-grouped-card pl-4" style={spot}>
          <View className="flex-1">
            <AppText className="font-t3-medium" numberOfLines={1}>{gt("Weekly plan")}</AppText>
            <AppText className="text-sm text-foreground-muted" numberOfLines={1}>{gt("Example session")}</AppText>
          </View>
          <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(180)} className="h-full justify-center bg-primary px-4">
            <AppText className="font-t3-medium text-primary-foreground">{gt("Settle")}</AppText>
          </Animated.View>
        </View>
      ) : null}
    </>
  );
}
