import { Pressable, View } from "react-native";
import { AppActivityIndicator } from "../components/ui/AppActivityIndicator";
import { AppText } from "../components/ui/AppText";
import { cn } from "../lib/cn";
import type { AtlassianCliAction } from "./use-atlassian-cli";

/** The one request of the setup that the host did not answer yet. */
export type SetupBusy = AtlassianCliAction["action"] | "remove" | null;

export function Waiting(props: { readonly text: string }) {
  return (
    <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2">
      <AppActivityIndicator colorClassName="accent-icon-muted" />
      <AppText className="shrink text-sm text-foreground-muted">{props.text}</AppText>
    </View>
  );
}

/** A link below the content of a step. */
export function TextButton(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      hitSlop={8}
      onPress={props.onPress}
      className={cn("self-start py-1 active:opacity-70", props.disabled && "opacity-45")}
    >
      <AppText className="text-sm font-t3-medium text-foreground-secondary underline">
        {props.label}
      </AppText>
    </Pressable>
  );
}
