import type { ServerUpdateProgress } from "@solus/client-core/server-update-steps";
import { View } from "react-native";
import { AppText } from "../components/ui/AppText";
import { SymbolView } from "../components/ui/AppSymbol";
import { Progress } from "../components/ui/Progress";

/** A Solus update that runs on a host, as the same steps desktop and web show:
 *  download, wait for active work, restart. The bar fills with the whole update. */
export function ServerUpdateSteps({ progress }: { progress: ServerUpdateProgress }) {
  return (
    <View className="gap-2 px-4 py-3">
      <View className="flex-row items-baseline justify-between gap-3">
        <AppText className="shrink text-base font-medium text-foreground">
          Updating to {progress.version}
        </AppText>
        <AppText className="text-sm text-foreground-muted">{progress.current}</AppText>
      </View>
      {progress.steps.map((step) => (
        <View
          key={step.key}
          className="flex-row items-center gap-2"
          accessible
          accessibilityLabel={`${step.label}, ${step.state === "done" ? "done" : step.state === "current" ? "now" : "next"}`}
        >
          <SymbolView
            name={step.state === "done" ? "checkmark.circle.fill" : step.state === "current" ? "circle.inset.filled" : "circle"}
            size={15}
            tintColorClassName={step.state === "current" ? "accent-primary-text" : step.state === "done" ? "accent-icon" : "accent-icon-subtle"}
            type="monochrome"
          />
          <AppText
            className={step.state === "pending" ? "text-sm text-foreground-muted" : step.state === "current" ? "text-sm font-medium text-foreground" : "text-sm text-foreground"}
          >
            {step.label}
          </AppText>
        </View>
      ))}
      <Progress value={progress.fraction} label="Update progress" className="mt-1" />
    </View>
  );
}
