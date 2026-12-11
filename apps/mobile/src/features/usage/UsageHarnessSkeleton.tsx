import { View } from "react-native";
import {
  usageReadingLayout,
  type UsageProviderGroup,
  type UsageReadingLayout,
} from "@solus/client-core/usage-limits";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import { t3DriverFor } from "./UsageSettingsViews";

function ReadingMeter() {
  return (
    <View className="gap-0.5">
      <View className="h-4 flex-row items-center justify-between gap-2">
        <View className="h-2.5 w-14 rounded bg-subtle-strong opacity-60" />
        <View className="h-2.5 w-10 rounded bg-subtle-strong opacity-50" />
      </View>
      <View className="h-2 rounded-full bg-subtle-strong" />
      <View className="h-4 flex-row items-center justify-end">
        <View className="h-2.5 w-20 rounded bg-subtle-strong opacity-50" />
      </View>
    </View>
  );
}

function ReadingBody({ layout }: { readonly layout: UsageReadingLayout }) {
  if (layout === "model-groups") {
    return (
      <View>
        {[0, 1].map((index) => (
          <View
            key={index}
            className={`gap-2.5 py-2.5 ${index === 0 ? "" : "border-t border-border-subtle"}`}
          >
            <View className="h-4.5 justify-center">
              <View className="h-3 w-20 rounded bg-subtle-strong" />
            </View>
            <ReadingMeter />
            <ReadingMeter />
          </View>
        ))}
      </View>
    );
  }
  return (
    <View className="gap-2.5">
      <View className="h-8 flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <View className="h-6 w-16 rounded-md bg-subtle-strong" />
          <View className="h-2.5 w-14 rounded bg-subtle-strong opacity-50" />
        </View>
        <View className="h-2.5 w-20 rounded bg-subtle-strong opacity-50" />
      </View>
      <View className="h-2 rounded-full bg-subtle-strong" />
      <View className="h-4 flex-row items-center justify-between gap-2 pt-0.5">
        <View className="h-2.5 w-16 rounded bg-subtle-strong opacity-50" />
        <View className="h-2.5 w-24 rounded bg-subtle-strong opacity-50" />
      </View>
    </View>
  );
}

export function UsageReadingHarness({ group }: { readonly group: UsageProviderGroup }) {
  return (
    <View className="gap-3 border-b border-border-subtle py-4.5">
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider={t3DriverFor(group.provider)} size={18} />
        <Text className="text-[15px] font-t3-semibold text-foreground" numberOfLines={1}>
          {group.label}
        </Text>
      </View>
      <View accessible={false} importantForAccessibility="no-hide-descendants">
        <ReadingBody layout={usageReadingLayout(group.provider)} />
      </View>
    </View>
  );
}

export function UsageHarnessSkeleton() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      className="gap-3 border-b border-border-subtle py-4.5"
    >
      <View className="min-h-6 flex-row items-center gap-2">
        <View className="size-4.5 rounded-full bg-subtle-strong" />
        <View className="h-3.5 w-28 rounded bg-subtle-strong" />
      </View>
      <ReadingBody layout="windows" />
    </View>
  );
}
