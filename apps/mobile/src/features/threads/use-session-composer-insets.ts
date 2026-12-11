import type { LegendListRef } from "@legendapp/list/react-native";
import { deriveBottomControlInsets } from "../../lib/reserved-regions";
import { useCallback, useState } from "react";
import { Platform, type LayoutChangeEvent } from "react-native";
import {
  KeyboardController,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import {
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useDeviceType } from "../../native/native-layout-metrics";
import { FLOATING_WORKING_CONTROL_COVERAGE } from "./floating-working-control";
import {
  derivePendingUserInputMaxHeight,
  ESTIMATED_KEYBOARD_HEIGHT,
  USER_INPUT_TOGGLE_DURATION_MS,
} from "./pendingUserInputLayout";
import { SHORT_DRAFT_VIEWPORT_HEIGHT } from "./NewTaskHero";
import { useThreadScrollCoordinator } from "./use-thread-scroll-coordinator";
import type { SharedValue } from "react-native-reanimated";
import { readKeyboardHeight, readLastShownKeyboardHeight, useKeyboardStateWhile } from "./session-keyboard-state";
import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";

export const USAGE_LIMITS_PANEL_GAP = 12;
export const FEED_END_GAP = 12;
const USAGE_LIMITS_PANEL_MIN_HEIGHT = 44;

const USER_INPUT_TOGGLE_TIMING = {
  duration: USER_INPUT_TOGGLE_DURATION_MS,
  easing: Easing.out(Easing.cubic),
};

export function useSessionComposerInsets(
  props: Pick<ThreadDetailScreenProps, "draftMode">,
  inputs: {
    readonly userInputToggle: { readonly requestId: string; readonly collapsed: boolean } | null;
    readonly activeUserInputRequestId: string | null;
    readonly usageLimitsShown: boolean;
    readonly questionInFlow: boolean;
    readonly deviceType: ReturnType<typeof useDeviceType>;
    readonly composerOwnsKeyboard: boolean;
    readonly sidebarSearchActive: boolean;
    readonly keyboardStateSuspect: boolean;
    readonly collapsedComposerHeight: number;
    readonly listRef: React.RefObject<LegendListRef | null>;
    readonly windowHeight: number;
    readonly navigationHeaderHeight: number;
    readonly draftContent: NonNullable<ThreadDetailScreenProps["draftMode"]>["content"] | null;
    readonly controlInsets: ReturnType<typeof deriveBottomControlInsets>;
    readonly composerKeyboardOffset: number;
    readonly composerBottomInset: number;
    readonly showFloatingStatus: boolean;
    readonly composerOverlapHeight: SharedValue<number>;
    readonly composerSlotHidden: boolean;
  },
) {
  const {
    userInputToggle, activeUserInputRequestId, usageLimitsShown, questionInFlow, deviceType,
    composerOwnsKeyboard, sidebarSearchActive, keyboardStateSuspect, collapsedComposerHeight,
    listRef, windowHeight, navigationHeaderHeight, draftContent, controlInsets,
    composerKeyboardOffset, composerBottomInset, showFloatingStatus, composerOverlapHeight,
    composerSlotHidden,
  } = inputs;
  const userInputToggled =
    userInputToggle !== null && userInputToggle.requestId === activeUserInputRequestId;
  const userInputCollapsed = userInputToggled && userInputToggle.collapsed;
  const usageLimitsOpen = usageLimitsShown && activeUserInputRequestId === null;
  const liveKeyboardHeight = useKeyboardStateWhile(usageLimitsOpen, readKeyboardHeight, 0);
  const isKeyboardVisible = useKeyboardStateWhile(
    questionInFlow,
    KeyboardController.isVisible,
    false,
  );
  const reservedKeyboardHeight =
    liveKeyboardHeight > 0 ? liveKeyboardHeight : readLastShownKeyboardHeight() || ESTIMATED_KEYBOARD_HEIGHT;
  const keyboardStickyEnabled =
    Platform.OS === "ios"
      ? deviceType !== "duo-unfolded" || (composerOwnsKeyboard && !sidebarSearchActive)
      : !keyboardStateSuspect;
  const estimatedOverlayHeight = collapsedComposerHeight;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const [composerMeasured, setComposerMeasured] = useState(questionInFlow);
  const onComposerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      contentInsetEndAdjustment.set(event.nativeEvent.layout.height);
      setComposerMeasured(true);
    },
    [contentInsetEndAdjustment],
  );
  const scrollCoordinator = useThreadScrollCoordinator({
    listRef,
    initialMode: props.draftMode ? "idle" : "opening",
  });
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [screenWidth, setScreenWidth] = useState<number | null>(null);
  const handleScreenLayout = (event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
    const width = Math.round(event.nativeEvent.layout.width);
    setScreenWidth((current) =>
      current !== null && Math.abs(current - width) <= 1 ? current : width,
    );
  };
  const screenAreaHeight = screenHeight ?? windowHeight;
  const draftAreaHeight = screenAreaHeight - navigationHeaderHeight;
  const shortDraftKeyboardHeight = useKeyboardStateWhile(
    Boolean(props.draftMode),
    () => {
      const keyboardHeight = readKeyboardHeight();
      return draftAreaHeight - keyboardHeight < SHORT_DRAFT_VIEWPORT_HEIGHT ? keyboardHeight : 0;
    },
    0,
  );
  const draftViewportHeight = draftAreaHeight - shortDraftKeyboardHeight;
  const { height: keyboardTranslation, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const hasDraft = draftContent !== null;
  const composerControlBottomInset = controlInsets.bottom;
  const composerKeyboardTranslation = useDerivedValue(() =>
    keyboardStickyEnabled
      ? keyboardTranslation.value + keyboardProgress.value * composerKeyboardOffset
      : 0,
  );
  const draftBottomInsetStyle = useAnimatedStyle(() => {
    if (!hasDraft) return {};
    return {
      bottom: contentInsetEndAdjustment.value + composerControlBottomInset - composerKeyboardTranslation.value,
    };
  });
  const pendingUserInputMaxHeight = useDerivedValue(() =>
    derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      composerOverlapHeight:
        composerBottomInset +
        (questionInFlow && showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0),
    }),
  );
  const questionBottomInset = activeUserInputRequestId !== null ? composerBottomInset : 0;
  const composerPanelsHeightStyle = useAnimatedStyle(() => ({
    maxHeight: pendingUserInputMaxHeight.value + questionBottomInset,
    flexGrow: 0,
  }));
  const approvalHeightStyle = useAnimatedStyle(() => ({
    maxHeight: derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      composerOverlapHeight: composerOverlapHeight.value,
    }),
    flexGrow: 0,
  }));
  const [usageLimitsLayout, setUsageLimitsLayout] = useState({ overlay: 0, panel: 0 });
  const handleComposerOverlayLayout = (event: LayoutChangeEvent) => {
    if (!questionInFlow) onComposerLayout(event);
    if (!usageLimitsOpen) return;
    const overlay = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) =>
      current.overlay === overlay ? current : { ...current, overlay },
    );
  };
  const handleUsageLimitsLayout = (event: LayoutChangeEvent) => {
    const panel = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) => (current.panel === panel ? current : { ...current, panel }));
  };
  const overlayBesideUsageLimits =
    usageLimitsLayout.overlay > 0
      ? usageLimitsLayout.overlay - usageLimitsLayout.panel
      : collapsedComposerHeight;
  const usageLimitsMaxHeight = Math.max(
    USAGE_LIMITS_PANEL_MIN_HEIGHT,
    Math.min(
      Math.round(screenAreaHeight * 0.4),
      screenAreaHeight -
        navigationHeaderHeight -
        reservedKeyboardHeight -
        overlayBesideUsageLimits -
        USAGE_LIMITS_PANEL_GAP * 2,
    ),
  );
  const userInputMotion = !userInputToggled
    ? "fresh"
    : userInputCollapsed
      ? "collapsed"
      : "expanded";
  const userInputCardProgress = useDerivedValue<number>(
    () =>
      userInputMotion === "fresh"
        ? 1
        : withTiming(userInputMotion === "collapsed" ? 0 : 1, USER_INPUT_TOGGLE_TIMING),
    [userInputMotion],
  );
  const userInputCardCoverage = useSharedValue(0);
  const userInputPanelsTop = useSharedValue(0);
  const userInputCardTop = useSharedValue(0);
  const composerPopoverHeight = useSharedValue(0);
  const reduceMotion = useReducedMotion();
  const floatingCoverageTarget = showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const floatingControlCoverage = useDerivedValue(
    () => withTiming(floatingCoverageTarget, { duration: 180, reduceMotion: ReduceMotion.System }),
    [floatingCoverageTarget],
  );
  const userInputCoverageApplies = Platform.OS === "ios" && activeUserInputRequestId !== null;
  const questionStatusSpace = useAnimatedStyle(() => ({ height: floatingControlCoverage.value }));
  const combinedContentInsetEndAdjustment = useSharedValue(
    questionInFlow
      ? 0
      : estimatedOverlayHeight + Math.max(FEED_END_GAP, floatingCoverageTarget),
  );
  useAnimatedReaction(
    () =>
      questionInFlow
        ? 0
        : contentInsetEndAdjustment.value +
          Math.max(FEED_END_GAP, floatingCoverageTarget) +
          (userInputCoverageApplies && userInputMotion !== "collapsed"
            ? userInputCardCoverage.value
            : 0),
    (value) => {
      combinedContentInsetEndAdjustment.set(value);
    },
    [questionInFlow, floatingCoverageTarget, userInputCoverageApplies, userInputMotion],
  );
  const composerPopoverLift = useDerivedValue(() =>
    withTiming(
      !composerSlotHidden && composerPopoverHeight.value > 0 ? composerPopoverHeight.value + 8 : 0,
      { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
    ),
  );
  const floatingControlLift = useDerivedValue(
    () =>
      Math.max(
        userInputCoverageApplies
          ? userInputCardProgress.value * userInputCardCoverage.value -
              userInputPanelsTop.value -
              userInputCardTop.value
          : 0,
        composerPopoverLift.value,
      ),
    [userInputCoverageApplies],
  );
  return {
    userInputCollapsed, usageLimitsOpen, isKeyboardVisible, keyboardStickyEnabled,
    estimatedOverlayHeight, composerMeasured, scrollCoordinator, screenWidth,
    handleScreenLayout, screenAreaHeight, draftViewportHeight, draftBottomInsetStyle,
    pendingUserInputMaxHeight, composerPanelsHeightStyle, approvalHeightStyle,
    handleComposerOverlayLayout, handleUsageLimitsLayout, usageLimitsMaxHeight,
    userInputCardProgress, userInputCardCoverage, userInputPanelsTop, userInputCardTop,
    composerPopoverHeight, reduceMotion, questionStatusSpace, combinedContentInsetEndAdjustment,
    floatingControlLift,
  };
}

export type SessionComposerInsets = ReturnType<typeof useSessionComposerInsets>;
