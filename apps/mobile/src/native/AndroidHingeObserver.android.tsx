import { requireNativeView } from "expo";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { VerticalHinge } from "../lib/layout";

interface ObserverProps extends ViewProps {
  readonly onHingeChange: (
    event: NativeSyntheticEvent<Partial<VerticalHinge & { readonly windowX: number }>>,
  ) => void;
}

const Observer = requireNativeView<ObserverProps>("T3FoldPosture");

export function AndroidHingeObserver(props: {
  readonly onChange: (hinge: VerticalHinge | null, windowHinge: VerticalHinge | null) => void;
}) {
  return (
    <Observer
      pointerEvents="none"
      onHingeChange={({ nativeEvent: { x, width, windowX } }) =>
        x === undefined || width === undefined || windowX === undefined
          ? props.onChange(null, null)
          : props.onChange({ x, width }, { x: windowX, width })
      }
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
    />
  );
}
