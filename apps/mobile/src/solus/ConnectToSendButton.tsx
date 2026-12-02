import { Pressable, View } from "react-native";
import type { SeatProvider } from "@solus/contracts/seats";
import { ProviderIcon } from "../components/ProviderIcon";
import { AppText as Text } from "../components/ui/AppText";
import { t3DriverFor } from "./UsageSettingsViews";

/**
 * The composer's send button while its agent is not connected for this person
 * on the host (design D1, recorded in UPSTREAM.md): the same corner, the next
 * thing to do. It runs the seat sign-in `/login` runs; what was written stays.
 */
export function ConnectToSendButton(props: {
  readonly provider: SeatProvider;
  readonly label: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className="min-h-[44px] shrink justify-center active:opacity-70"
    >
      <View className="h-[30px] flex-row items-center gap-2 rounded-full bg-foreground pr-3 pl-2.5">
        <ProviderIcon provider={t3DriverFor(props.provider)} size={14} />
        <Text numberOfLines={1} className="shrink text-sm font-t3-medium text-screen">
          {props.label}
        </Text>
      </View>
    </Pressable>
  );
}
