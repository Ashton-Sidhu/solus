import { useGT } from "gt-react-native";
import type { AgentId, ReasoningEffort } from "@solus/contracts/types";
import { modelOptionsSummary } from "@solus-mobile/features/conversation/lib/run-settings";
import { t3DriverFor } from "../features/usage/UsageSettingsViews";
import { AppText as Text } from "./ui/AppText";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon } from "./ProviderIcon";

export function ComposerModelControl(props: {
  readonly provider: AgentId;
  readonly model: string | null;
  readonly label: string;
  readonly reasoningEffort: ReasoningEffort;
  readonly fastMode: boolean;
  readonly surfaceColor: string;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly iconOnly?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const summary = modelOptionsSummary(props);
  return (
    <ComposerInlineControl
      accessibilityLabel={[gt("Model and reasoning settings"), props.label, summary].join(", ")}
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) => <ProviderIcon provider={t3DriverFor(props.provider)} size={size} />}
      label={props.label}
      iconOnly={props.iconOnly}
      suffix={
        <Text
          className={
            props.size === "large" ? "text-sm text-foreground-muted" : "text-xs text-foreground-muted"
          }
          numberOfLines={1}
        >
          {summary}
        </Text>
      }
      maxWidth="100%"
      onPress={props.onPress}
    />
  );
}
