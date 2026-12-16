import type { ComposerSkill } from "@solus/client-core/composer-skills";
import type { ComposerTriggerKind } from "@solus-mobile/lib/shared/composerTrigger";
import { msg, useMessages } from "gt-react-native";
import { memo } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import type { ComposerPullRequest } from "../../lib/composerPullRequests";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { useComposerCommandMenu, type ComposerCommandMenuInput } from "./use-composer-command-menu";
export type ComposerCommandItem =
  | {
      readonly id: string;
      readonly type: "skill-text";
      readonly skill: ComposerSkill;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "pull-request";
      readonly pullRequest: ComposerPullRequest;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "path";
      readonly path: string;
      readonly kind: "file" | "directory";
      readonly projectFolder?: true;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "session";
      readonly hostId: string;
      readonly sessionId: string;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "slash-command";
      readonly command: string;
      readonly label: string;
      readonly description: string;
    };

interface ComposerCommandPopoverProps {
  readonly items: ReadonlyArray<ComposerCommandItem>;
  readonly triggerKind: ComposerTriggerKind | null;
  readonly isLoading: boolean;
  readonly error?: string | null;
  readonly onSelect: (item: ComposerCommandItem) => void;
}

function PopoverSurface(props: { readonly children: React.ReactNode; readonly style?: ViewStyle }) {
  const baseStyle: ViewStyle = {
    borderRadius: 16,
    overflow: "hidden",
    ...props.style,
  };

  return (
    <GlassSurface
      glassEffectStyle="clear"
      tintColorClassName="accent-glass-surface"
      style={baseStyle}
    >
      {props.children}
    </GlassSurface>
  );
}

function itemIcon(item: ComposerCommandItem): AppSymbolName | null {
  switch (item.type) {
    case "pull-request":
      return pullRequestStatus(item.pullRequest).icon;
    case "skill-text":
    case "slash-command":
      return "terminal";
    case "path":
      return null;
    case "session":
      return "text.bubble";
  }
}

function groupLabel(
  triggerKind: ComposerTriggerKind | null,
  items: ReadonlyArray<ComposerCommandItem>,
  resolve: MessageResolver,
): string | null {
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("Pull requests"));
    case "skill-text":
      return resolve(msg("Insert skill instructions"));
    case "slash-command":
      return resolve(msg("Commands"));
    case "path":
      return items.every((item) => item.type === "path")
        ? resolve(msg("Files"))
        : resolve(msg("Mentions"));
    default:
      return null;
  }
}

function emptyText(
  triggerKind: ComposerTriggerKind | null,
  isLoading: boolean,
  resolve: MessageResolver,
): string {
  if (isLoading) {
    return triggerKind === "path" ? resolve(msg("Searching files…")) : resolve(msg("Loading…"));
  }
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("No matching pull requests."));
    case "path":
      return resolve(msg("No matching mentions."));
    case "slash-command":
      return resolve(msg("No matching commands."));
    default:
      return resolve(msg("No results."));
  }
}

const CommandRow = memo(function CommandRow(props: {
  readonly item: ComposerCommandItem;
  readonly onPress: () => void;
  readonly isLast: boolean;
}) {
  const iconName = itemIcon(props.item);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="flex-row items-center gap-2.5 border-border px-3.5 py-2.5 active:opacity-60"
      style={{ borderBottomWidth: props.isLast ? 0 : StyleSheet.hairlineWidth }}
    >
      {props.item.type === "path" ? (
        <PierreEntryIcon path={props.item.path} kind={props.item.kind} size={16} />
      ) : iconName ? (
        <SymbolView
          name={iconName}
          size={14}
          tintColorClassName={
            props.item.type === "pull-request"
              ? pullRequestStatus(props.item.pullRequest).tint
              : "accent-icon-subtle"
          }
          type="monochrome"
        />
      ) : null}
      <Text
        className={cn(
          "shrink-0 text-base font-t3-medium text-foreground",
          props.item.type === "session" && "max-w-[45%]",
        )}
        numberOfLines={1}
      >
        {props.item.label}
      </Text>
      {props.item.description ? (
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {props.item.description}
        </Text>
      ) : null}
    </Pressable>
  );
});

export const ComposerCommandPopover = memo(function ComposerCommandPopover(
  props: ComposerCommandPopoverProps,
) {
  const m = useMessages();
  const label = groupLabel(props.triggerKind, props.items, m);

  return (
    <PopoverSurface>
      {label ? (
        <View className="px-3.5 pt-2.5 pb-1">
          <Text className="text-3xs font-t3-bold tracking-[0.8px] uppercase text-foreground-muted">
            {label}
          </Text>
        </View>
      ) : null}
      {props.items.length > 0 ? (
        <ScrollView
          className="max-h-[180px]"
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          {props.items.map((item, index) => (
            <CommandRow
              key={item.id}
              item={item}
              onPress={() => props.onSelect(item)}
              isLast={index === props.items.length - 1}
            />
          ))}
        </ScrollView>
      ) : (
        <View className="px-3.5 py-2.5">
          <Text className="text-xs text-foreground-tertiary">
            {props.error ?? emptyText(props.triggerKind, props.isLoading, m)}
          </Text>
        </View>
      )}
    </PopoverSurface>
  );
});

export const ComposerCommandMenu = memo(function ComposerCommandMenu(
  props: ComposerCommandMenuInput & { readonly hidden: boolean },
) {
  const menu = useComposerCommandMenu({ ...props, enabled: props.enabled && !props.hidden });
  if (
    props.hidden ||
    !menu.trigger ||
    (menu.items.length === 0 && menu.trigger.kind !== "pull-request" &&
      !(menu.trigger.kind === "skill-text" && (menu.isLoading || menu.error)))
  ) {
    return null;
  }
  return (
    <ComposerPopoverAnchor>
      <ComposerCommandPopover
        items={menu.items}
        triggerKind={menu.trigger.kind}
        isLoading={menu.isLoading}
        error={menu.error}
        onSelect={menu.onSelect}
      />
    </ComposerPopoverAnchor>
  );
});
