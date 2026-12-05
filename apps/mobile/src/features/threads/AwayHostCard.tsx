import { useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import type { AwayHostCardModel } from "./awayHostCardContent";

function SolusMark() {
  return (
    <Svg width={18} height={18} viewBox="0 0 18 18" accessibilityElementsHidden>
      <Circle cx={9} cy={9} r={4.8} fill="#b45a3c" />
      {["M9,1 A8,8 0 0 1 17,9", "M15.72,14.44 A8,8 0 0 1 6.44,16.68", "M2.28,14.44 A8,8 0 0 1 1,6.44"].map((d) => (
        <Path key={d} d={d} fill="none" stroke="#d97757" strokeWidth={1.7} strokeLinecap="round" />
      ))}
    </Svg>
  );
}

function SourceRow(props: {
  readonly mark: ReactNode;
  readonly name: string;
  readonly state: string;
  readonly action: { readonly label: string } | null;
  readonly isPrimary: boolean;
  readonly onAction: () => void;
}) {
  return (
    <View
      className={cn(
        "flex-row items-center gap-3 rounded-2xl bg-grouped-card px-3.5 py-3",
        Platform.OS !== "android" && "shadow-md shadow-adaptive-black-a10-a25",
      )}
    >
      <View className="size-[18px] items-center justify-center">{props.mark}</View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
          {props.name}
        </Text>
        <Text className="text-xs leading-4 text-foreground-muted">{props.state}</Text>
      </View>
      {props.action ? (
        <Button
          label={props.action.label}
          accessibilityLabel={`${props.action.label}: ${props.name}`}
          tone={props.isPrimary ? "primary" : "secondary"}
          size="compact"
          onPress={props.onAction}
        />
      ) : null}
    </View>
  );
}

export function AwayHostCard(props: {
  readonly card: AwayHostCardModel;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly horizontalPadding: number;
}) {
  const { content } = props.card;
  const [isDetailsOpen, setDetailsOpen] = useState(false);
  const code = content.failure?.code ?? null;
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        alignItems: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 16,
      }}
    >
      <View className="w-full max-w-[420px] gap-4">
        <View className="gap-1.5 px-1">
          <Text accessibilityRole="header" className="font-t3-bold text-lg text-foreground">
            {content.title}
          </Text>
          <Text className="text-sm leading-normal text-foreground-secondary">{content.summary}</Text>
        </View>
        <View className="gap-2.5">
          <SourceRow
            mark={
              <SymbolView
                name={content.host.os ? `os.${content.host.os}` : "desktopcomputer"}
                size={18}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            }
            name={content.host.name}
            state={content.host.state}
            action={content.host.action}
            isPrimary={content.primary === "host"}
            onAction={props.card.onHostAction}
          />
          {content.cloud ? (
            <SourceRow
              mark={<SolusMark />}
              name="Solus Cloud"
              state={content.cloud.state}
              action={content.cloud.action}
              isPrimary={content.primary === "cloud"}
              onAction={props.card.onCloudAction}
            />
          ) : null}
        </View>
        {code ? (
          <View className="gap-1 px-1">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isDetailsOpen }}
              className="flex-row items-center gap-1 self-start py-1 active:opacity-60"
              onPress={() => setDetailsOpen((open) => !open)}
            >
              <SymbolView
                name={isDetailsOpen ? "chevron.down" : "chevron.right"}
                size={11}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
              <Text className="text-xs text-foreground-muted">Details</Text>
            </Pressable>
            {isDetailsOpen ? (
              <Text selectable className="font-mono text-xs text-foreground-muted">
                {code}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}
