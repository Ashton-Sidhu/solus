import type { SessionPullRequestLink } from "@solus/contracts/session-pull-requests";
import { sortLinkedPullRequests, type LinkedPrSort } from "@solus/client-core/linked-pr-sort";
import { sameItems } from "@solus/client-core/keep-equal";
import { useListened } from "@solus-mobile/app/app-context";
import { isShownPullRequest } from "@solus-mobile/features/sessions/session-row";
import type { PullRequest } from "@solus/contracts/providers";
import { useGT, useMessages } from "gt-react-native";
import { memo, useEffect, useMemo } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { RelativeTime } from "../../components/RelativeTime";
import { solus } from "../../runtime";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import type { LinkedPullRequestActions } from "./useLinkedPullRequestActions";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

const NO_LINKS: readonly SessionPullRequestLink[] = [];

export function isOpenPullRequestLink(link: SessionPullRequestLink): boolean {
  return !link.snapshot || link.snapshot.state === "open";
}

export function useLinkedPullRequestLines(
  hostId: string,
  links: readonly SessionPullRequestLink[] = NO_LINKS,
  sort: LinkedPrSort,
) {
  const shown = useMemo(() => links.filter(isShownPullRequest), [links]);
  useEffect(() => {
    if (shown.length < 2) return;
    const stops = shown.map((link) => solus.pullRequests.wantLinked(hostId, link.repository, link.number));
    return () => stops.forEach((stop) => stop());
  }, [hostId, shown]);
  const read = useMemo(() => {
    let held: (PullRequest | null)[] = [];
    return () => {
      const next = shown.map((link) => solus.pullRequests.linkedOf(hostId, link.repository, link.number));
      if (!sameItems(next, held)) held = next;
      return held;
    };
  }, [hostId, shown]);
  const live = useListened(solus.pullRequests.changes, read);
  return useMemo(() => {
    const rows = shown.map((link, index) => {
      const pr = live[index];
      if (!pr || (link.snapshot && Date.parse(link.snapshot.updatedAt) > Date.parse(pr.updatedAt))) return link;
      return { ...link, snapshot: pr };
    });
    return sortLinkedPullRequests(rows, sort, (link) => ({
      repository: link.repository, number: link.number, pullRequest: link.snapshot,
    }));
  }, [shown, live, sort]);
}

export function linkedPullRequestKey(link: SessionPullRequestLink) {
  return `${link.repository}#${link.number}`;
}

function shownRepository(repository: string) {
  return repository.split("/").slice(1).join("/") || repository;
}

export const LinkedPullRequestRow = memo(function LinkedPullRequestRow(props: {
  readonly link: SessionPullRequestLink;
  readonly separator: boolean;
  readonly openPullRequest: (url: string) => Promise<boolean>;
  readonly actions: LinkedPullRequestActions | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { link } = props;
  const snapshot = link.snapshot;
  const status = snapshot ? pullRequestStatus({ state: snapshot.state, isDraft: snapshot.draft }, messages) : null;
  const watching = isOpenPullRequestLink(link) && (props.actions?.isWatching(link) ?? link.watch !== undefined);
  const repository = shownRepository(link.repository);
  const title = snapshot?.title ?? (link.title || gt("Waiting for host state"));
  const metaLineHeight = useScaledTextRole("label").lineHeight * useWindowDimensions().fontScale;
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        gt("Pull request {number}, {title}", { number: link.number, title }),
        status?.label,
        repository,
        watching ? gt("watching") : undefined,
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={props.actions ? gt("Touch and hold for actions.") : undefined}
      onPress={() => {
        void props.openPullRequest(link.url).then((opened) => {
          if (!opened) Dialog.alert(gt("Unable to open PR"), gt("The pull request could not be opened."));
        });
      }}
      className="flex-row gap-3 rounded-xl pl-4 pr-4 active:bg-row-hover"
    >
      <View className="self-start pt-2.5">
        <SymbolView
          name={status?.icon ?? PullRequestGlyph.pullRequest}
          size={20}
          tintColorClassName={status?.tint ?? "accent-icon-muted"}
        />
      </View>
      <View
        className={cn(
          "min-w-0 flex-1 gap-1 py-2.5",
          props.separator && "border-b border-border-subtle",
        )}
      >
        <View className="flex-row items-center gap-1.5">
          <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
            {repository}
          </Text>
          <Text className="shrink-0 text-xs text-foreground-tertiary">#{link.number}</Text>
          <View className="flex-1" />
          {watching ? (
            <SymbolView name="eye" size={13} tintColorClassName="accent-foreground-muted" />
          ) : null}
          {snapshot?.updatedAt ? (
            <View className="flex-row items-center" style={{ height: metaLineHeight }}>
              <Text className="text-2xs tabular-nums text-foreground-tertiary">
                <RelativeTime timestamp={snapshot.updatedAt} />
              </Text>
            </View>
          ) : null}
        </View>
        <Text
          className="text-base leading-5 font-t3-medium text-foreground"
          numberOfLines={2}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
      </View>
    </Pressable>
  );
  const actions = props.actions;
  if (actions === null) return row;
  return (
    <Menu
      shouldOpenOnLongPress
      title={`#${link.number} · ${repository}`}
      actions={actions.menuActions(link)}
      onPressAction={({ nativeEvent }) => actions.onMenuAction(link, nativeEvent.event)}
    >
      {row}
    </Menu>
  );
});
