import { useLayoutEffect, useState, type ReactNode } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

export function AnimatedComposerSection(props: {
  readonly open: boolean;
  readonly initialHeight: number;
  readonly children: ReactNode;
}) {
  const [rendered, setRendered] = useState<ReactNode>(props.open ? props.children : null);
  const mounted = rendered !== null;
  const measuredHeight = useSharedValue(props.open ? props.initialHeight : 0);
  const progress = useSharedValue(props.open ? 1 : 0);

  if (props.open && props.children !== rendered) {
    setRendered(props.children);
  }

  useLayoutEffect(() => {
    if (!mounted) return;
    const timing = {
      duration: 190,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    };
    if (props.open) {
      progress.value = withTiming(1, timing);
      return;
    }
    progress.value = withTiming(0, { ...timing, duration: 170 });
    const timer = setTimeout(() => {
      setRendered(null);
    }, 185);
    return () => clearTimeout(timer);
  }, [props.open, mounted, progress]);

  const containerStyle = useAnimatedStyle(() => ({
    height: measuredHeight.value * progress.value,
    opacity: progress.value,
    overflow: "hidden",
  }));

  if (!mounted && !props.open) return null;

  return (
    <Animated.View
      pointerEvents={props.open ? "auto" : "none"}
      style={containerStyle}
    >
      <View
        style={{ position: "absolute", left: 0, right: 0, top: 0 }}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          if (next > 0) measuredHeight.value = next;
        }}
      >
        {props.open ? props.children : rendered}
      </View>
    </Animated.View>
  );
}
