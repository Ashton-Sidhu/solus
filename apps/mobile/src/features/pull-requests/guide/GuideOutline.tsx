import { Button } from "../../../components/ui/Button";
import type { GuideFileRef, GuideSection } from "@solus/contracts/review";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { PullRequestMarkdown } from "../PullRequestMarkdown";
import { Menu } from "../../../components/ui/Menu";

import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { sectionFilePaths } from "./reviewGuideTour";

export type GuideOutlineSection = Pick<GuideSection, "title" | "attention"> & {
  readonly files: readonly Pick<GuideFileRef, "path">[];
};

export function GuideOutline({
  guide,
  onOpen,
  onRewrite,
  compact = false,
}: {
  readonly guide: {
    readonly sections: readonly GuideOutlineSection[];
    readonly summary?: string;
    readonly headSha?: string;
  };
  readonly onOpen: (position: number) => void;
  readonly compact?: boolean;
  readonly onRewrite?: () => void;
}) {
  const gt = useGT();
  const { appearance, setCodeWordBreak } = useAppearancePreferences();
  const files = new Set(guide.sections.flatMap(sectionFilePaths));
  return (
    <View>
      <View className={compact ? "mb-1 flex-row items-center justify-between" : "mb-5 flex-row items-center justify-between"}>
        <View className="flex-row items-baseline gap-2">
          <Text className="text-base font-t3-semibold">
            {gt("{count, plural, one {{count} stop} other {{count} stops}}", {
              count: guide.sections.length,
            })}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {gt("{count, plural, one {through {count} file} other {through {count} files}}", {
              count: files.size,
            })}
          </Text>
        </View>
        <Menu
          title={gt("Guide options")}
          actions={[
            {
              id: "word-wrap",
              title: gt("Word wrap"),
              image: "text.alignleft",
              state: appearance.codeWordBreak ? "on" : "off",
            },
            ...(onRewrite
              ? [{ id: "rewrite", title: gt("Rewrite guide"), image: "arrow.clockwise" }]
              : []),
          ]}
          onPressAction={({ nativeEvent }) =>
            nativeEvent.event === "word-wrap"
              ? setCodeWordBreak(!appearance.codeWordBreak)
              : onRewrite?.()
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Guide options")}
            className="h-11 w-11 items-center justify-center rounded-full active:bg-grouped-card"
          >
            <SymbolView name="ellipsis" size={20} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </Menu>
      </View>
      {guide.summary ? (
        <View className="mb-6">
          <PullRequestMarkdown lineBreaks={false} markdown={guide.summary} />
        </View>
      ) : null}
      {guide.sections.map((stop, position) => {
        const paths = sectionFilePaths(stop);
        const firstPath = paths[0];
        const filename = firstPath?.split("/").at(-1);
        return (
          <Pressable
            key={`${guide.headSha}:${position}:${stop.title}`}
            accessibilityRole="button"
            accessibilityLabel={gt("Stop {position}: {title}", {
              position: position + 1,
              title: stop.title,
            })}
            onPress={() => onOpen(position)}
            className="flex-row gap-4 active:opacity-60"
          >
            <View className="w-8 items-center">
              <View className="h-8 w-8 items-center justify-center rounded-full border border-border bg-grouped-card">
                <Text className="text-sm font-t3-medium tabular-nums">{position + 1}</Text>
              </View>
              {position < guide.sections.length - 1 ? (
                <View className={compact ? "w-px flex-1 bg-border-subtle" : "min-h-5 w-px flex-1 bg-border-subtle"} />
              ) : null}
            </View>
            <View className={compact ? "min-w-0 flex-1 gap-0.5 pb-3 pt-0.5" : "min-w-0 flex-1 gap-2 pb-7 pt-0.5"}>
              <Text className="text-base leading-6 font-t3-medium">{stop.title}</Text>
              <View className="flex-row items-center gap-1.5">
                {stop.attention ? (
                  <SymbolView name="eye" size={14} tintColorClassName="accent-warning-foreground" />
                ) : null}
                <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
                  {filename ?? gt("Context", { $context: "guide stop with no file" })}
                  {paths.length > 1 ? ` +${paths.length - 1}` : ""}
                </Text>
              </View>
            </View>
            <View className="pt-2">
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
            </View>
          </Pressable>
        );
      })}
      {guide.sections.length ? (
        <View className="self-end">
          <Button
            label={gt("Start tour")}
            tone="text"
            onPress={() => onOpen(0)}
            icon="arrow.right"
          />
        </View>
      ) : null}
    </View>
  );
}
