import { useRef, useState, type ReactNode } from "react";
import { I18nManager, Platform, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  type LayoutAnimationFunction,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from "react-native-reanimated";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAdaptiveWorkspaceLayout } from "../features/layout/AdaptiveWorkspaceLayout";
import { useSidebarWorkspaceTabs } from "../features/layout/workspace/useSystemWorkspaceTabBar";
import { useAndroidFloatingTabs } from "../features/settings/appearance/AppearancePreferencesProvider";
import { COMPACT_EDITOR_SLOT_INSET, compactEditorInsets } from "../features/threads/compactEditorInsets";
import {
  useDeviceType,
  useDuoBottomBarInset,
  useNativeLayoutMetrics,
} from "../native/native-layout-metrics";
import type { ScaledTextRole } from "../features/settings/appearance/useScaledTextRole";
import { MOBILE_TYPOGRAPHY } from "../lib/typography";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import { GlassSurface } from "./ui/GlassSurface";

const COLLAPSED_EDITOR_DEFAULT_INSET = 6;

const LOWERCASE_MIDLINE_EM = 0.562;

function lowercaseMidline(text: ScaledTextRole): number {
  return text.lineHeight - LOWERCASE_MIDLINE_EM * text.fontSize;
}

function collapsedEditorInset(text: ScaledTextRole): number {
  const shift = lowercaseMidline(text) - lowercaseMidline(MOBILE_TYPOGRAPHY.body);
  return Math.max(0, Math.round(COLLAPSED_EDITOR_DEFAULT_INSET - shift));
}

export const COMPOSER_CONTENT_INSET = 14;
const EXPANDED_EDITOR_BOTTOM = 52;

export function useCompactComposerEditor(text: ScaledTextRole, hasText: boolean, animate: boolean, dictating: boolean) {
  const [contentHeight, setContentHeight] = useState(0);
  const [overflowsWidth, setOverflowsWidth] = useState(false);
  const contentWidth = useRef(0);
  const [rowWidth, setRowWidth] = useState(0);
  const [slot, setSlot] = useState({ x: 0, width: 0 });
  const inset =
    Platform.OS === "android" ? COLLAPSED_EDITOR_DEFAULT_INSET : collapsedEditorInset(text);
  const minimum = Math.max(INLINE_EDITOR_HEIGHT, Math.ceil(text.lineHeight) + 2 * inset);
  const height = Math.max(
    minimum,
    Math.min(text.lineHeight * 4 + 2 * inset, contentHeight + 2 * inset),
  );
  const isExpanded = hasText && (contentHeight > text.lineHeight * 1.5 || overflowsWidth);
  const hideDraftRow = dictating && !isExpanded;
  const hideDraftControls = dictating && isExpanded;
  const controlsStyle: ViewStyle | undefined = hideDraftControls
    ? { display: "none" }
    : isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined;
  const compactRowHeight = Math.max(44, minimum);
  const compactPadding = compactRowHeight - minimum;
  const compactInsets = compactEditorInsets({
    slotX: slot.x,
    slotWidth: slot.width,
    rowWidth,
    isRTL: I18nManager.isRTL,
  });
  const compactWidth = Math.max(0, slot.width - 2 * COMPACT_EDITOR_SLOT_INSET);
  const editorWidth = isExpanded ? rowWidth - 2 * COMPOSER_CONTENT_INSET : compactWidth;
  const targetHeight = isExpanded ? height : minimum;
  const editorHeight = useDerivedValue(() =>
    animate ? withTiming(targetHeight, LINE_TIMING) : targetHeight,
  );
  const expansion = useDerivedValue(() => {
    const target = isExpanded ? 1 : 0;
    return animate ? withTiming(target, EXPANSION_TIMING) : target;
  });
  const editorStyle = useAnimatedStyle(() => {
    const progress = expansion.value;
    return {
      position: "absolute",
      overflow: "hidden",
      opacity: isExpanded || compactWidth > 0 ? 1 : 0,
      height: editorHeight.value,
      top: (compactPadding / 2) * (1 - progress),
      left: compactInsets.left + (COMPOSER_CONTENT_INSET - compactInsets.left) * progress,
      right: compactInsets.right + (COMPOSER_CONTENT_INSET - compactInsets.right) * progress,
    };
  });
  const containerStyle = useAnimatedStyle(() => ({
    height: editorHeight.value + compactPadding + (EXPANDED_EDITOR_BOTTOM - compactPadding) * expansion.value,
  }));
  return {
    isExpanded,
    hideDraftRow,
    hideDraftControls,
    controlsStyle,
    containerStyle,
    toolbarControlsEntering:
      animate && isExpanded
        ? FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS / 2)
            .duration(COMPOSER_TRANSITION_DURATION_MS / 2)
            .reduceMotion(ReduceMotion.System)
        : undefined,
    editorStyle: [editorStyle, Platform.OS === "android" && hideDraftRow ? { display: "none" as const } : undefined],
    onRowLayout: (event: { nativeEvent: { layout: { width: number } } }) => {
      const { width } = event.nativeEvent.layout;
      if (rowWidth !== width) setRowWidth(width);
    },
    onEditorLayout: (event: { nativeEvent: { layout: { x: number; width: number } } }) => {
      if (isExpanded) return;
      const { x, width } = event.nativeEvent.layout;
      if (slot.x === x && slot.width === width) return;
      setSlot({ x, width });
      const available = Math.max(0, width - 2 * COMPACT_EDITOR_SLOT_INSET);
      setOverflowsWidth(available > 0 && contentWidth.current > available);
    },
    editorProps: {
      singleLineCentered: !isExpanded,
      scrollEnabled: Platform.OS === "android" || contentHeight >= text.lineHeight * 4,
      contentInsetVertical: inset,
      onContentSizeChange: (size: { width: number; height: number }) => {
        contentWidth.current = size.width;
        const measuredHeight = Math.min(size.height, text.lineHeight * 4);
        if (measuredHeight !== contentHeight) setContentHeight(measuredHeight);
        const overflow = compactWidth > 0 && size.width > compactWidth;
        if (overflow !== overflowsWidth) setOverflowsWidth(overflow);
      },
      style: { flex: 1, width: animate && editorWidth > 0 ? editorWidth : undefined },
    },
  };
}

export const COMPOSER_TRANSITION_DURATION_MS = 220;
const COMPOSER_TIMING = { duration: COMPOSER_TRANSITION_DURATION_MS, reduceMotion: ReduceMotion.System };
const EXPANSION_TIMING = { ...COMPOSER_TIMING, easing: Easing.out(Easing.cubic) };
const LINE_TIMING = { ...EXPANSION_TIMING, duration: 130 };
const composerHeightTransition: LayoutAnimationFunction = (values) => {
  "worklet";
  return {
    initialValues: {
      originX: values.targetOriginX,
      originY: values.currentOriginY,
      width: values.targetWidth,
      height: values.currentHeight,
    },
    animations: {
      originX: values.targetOriginX,
      originY: withTiming(values.targetOriginY, COMPOSER_TIMING),
      width: values.targetWidth,
      height: withTiming(values.targetHeight, COMPOSER_TIMING),
    },
  };
};
const COMPOSER_LAYOUT_TRANSITION = Platform.OS === "android" ? undefined : composerHeightTransition;
export const INLINE_EDITOR_MIN_WIDTH = "40%";
const INLINE_EDITOR_HEIGHT = 36;

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

export function ComposerSurface(props: {
  readonly children: ReactNode;
  readonly style: ViewStyle;
  readonly animateLayout?: boolean;
}) {
  const colors = useUniwindTheme();
  const targetBorderRadius =
    typeof props.style.borderRadius === "number" ? props.style.borderRadius : 0;
  const shouldAnimate = props.animateLayout !== false && Platform.OS !== "android";
  const animatedBorderRadius = useDerivedValue(() =>
    shouldAnimate
      ? withTiming(targetBorderRadius, COMPOSER_TIMING)
      : targetBorderRadius,
  );
  const borderCurve = props.style.borderCurve;
  const animatedShapeStyle = useAnimatedStyle(() => ({
    borderRadius: animatedBorderRadius.value,
    ...(borderCurve ? { borderCurve } : {}),
  }));
  const layoutTransition = shouldAnimate ? COMPOSER_LAYOUT_TRANSITION : undefined;

  return (
    <Animated.View
      className={
        Platform.OS === "android" ? undefined : "shadow-[0_6px_28px] shadow-adaptive-black-a15-a35"
      }
      layout={layoutTransition}
      style={[
        animatedShapeStyle,
        {
          overflow: "hidden",
        },
      ]}
    >
      <AnimatedGlassSurface
        chrome="none"
        fallbackColor={colors["--color-composer-surface"]}
        fallbackClassName="border border-composer-border"
        glassEffectStyle="regular"
        pointerEvents="none"
        tintColor="transparent"
        layout={layoutTransition}
        style={[{ position: "absolute", inset: 0 }, animatedShapeStyle]}
      >
        {null}
      </AnimatedGlassSurface>
      <Animated.View
        collapsable={false}
        layout={layoutTransition}
        style={[props.style, animatedShapeStyle]}
      >
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}

export const COMPOSER_BOTTOM_GUTTER = 6;

export function useComposerChrome() {
  const { layout } = useAdaptiveWorkspaceLayout();
  const floatingSidebarComposer = useAndroidFloatingTabs() && layout.usesSplitView;
  const sidebarWorkspaceTabs = useSidebarWorkspaceTabs();
  const deviceType = useDeviceType();
  const usesLargeControls = sidebarWorkspaceTabs === "picker" || deviceType === "pad";
  return {
    usesLargeControls,
    controlSize: usesLargeControls ? ("large" as const) : ("regular" as const),
    borderRadius: usesLargeControls ? 31 : 27,
    paddingVertical: usesLargeControls ? 9 : floatingSidebarComposer ? 6 : 2,
  };
}

export function useComposerBottomInset() {
  const insets = useSafeAreaInsets();
  const windowMetrics = useNativeLayoutMetrics();
  const { layout } = useAdaptiveWorkspaceLayout();
  const bottomBarInset = useDuoBottomBarInset();
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  const bottomSafeArea =
    Platform.OS === "ios" ? (windowMetrics?.safeArea.bottom ?? insets.bottom) : insets.bottom;
  const alignedBottomInset =
    bottomBarInset ??
    (Platform.OS === "ios" && Platform.isPad
      ? Math.max(bottomSafeArea, 12) - (layout.usesSplitView ? 5 : 0)
      : undefined);
  return Math.max(
    0,
    (alignedBottomInset !== undefined
      ? alignedBottomInset - COMPOSER_BOTTOM_GUTTER
      : Math.max(bottomSafeArea, 12)) - (hasSidebarTabBar ? 3 : 0),
  );
}

export function useComposerTextStyle(text: ScaledTextRole) {
  return { ...text, color: useUniwindTheme()["--color-foreground"] };
}
