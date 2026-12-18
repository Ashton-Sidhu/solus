import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { PullRequestRef } from "@solus-mobile/features/prs/pull-request-directory";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { prArtifactIsOutdated, type PrArtifact } from "@solus/contracts/pr-artifacts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { solus } from "../../runtime";
import { InlineHtmlRender } from "../threads/HtmlRenderWebView";
import { PullRequestCardGroup } from "./PullRequestControls";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { usePullRequestConnected } from "./usePullRequestConnected";

function htmlSource(html: string): string {
  const escaped = html.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<pre style="margin:0;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;word-break:break-all">${escaped}</pre>`;
}

function ArtifactBody(props: { readonly target: PullRequestRef; readonly artifact: PrArtifact }) {
  const gt = useGT();
  const messages = useMessages();
  const artifacts = solus.pullRequestArtifacts;
  const key = artifacts.bodyKey(props.target, props.artifact.number);
  const query = useHostQuery(artifacts.bodies, key);
  const [previewedVersion, setPreviewedVersion] = useState<string | null>(null);
  const content = query.data;
  if (content === null)
    return query.error ? (
      <View className="items-start gap-3">
        <Text selectable className="text-sm text-foreground-muted">
          {errorDisplayMessage(query.error, messages) ?? query.error.message}
        </Text>
        <Button label={gt("Retry")} tone="secondary" size="compact" onPress={query.refresh} />
      </View>
    ) : (
      <AppActivityIndicator className="my-6" colorClassName="accent-icon" />
    );
  if (content.artifact.format !== "html") return <PullRequestMarkdown markdown={content.body} />;
  const version = `${content.artifact.number}:${content.artifact.updatedAt}`;
  const isPreviewing = previewedVersion === version;
  return (
    <View className="gap-3">
      <SegmentedControl
        size="compact"
        options={[
          { value: "source", label: gt("Source") },
          { value: "preview", label: gt("Preview") },
        ]}
        selected={isPreviewing ? "preview" : "source"}
        onSelect={(mode) => setPreviewedVersion(mode === "preview" ? version : null)}
      />
      <InlineHtmlRender
        key={isPreviewing ? "preview" : "source"}
        isolated
        title={content.artifact.name}
        html={isPreviewing ? content.body : htmlSource(content.body)}
        heightCacheKey={`${key}:${isPreviewing ? "preview" : "source"}`}
      />
    </View>
  );
}

function ArtifactRow(props: {
  readonly target: PullRequestRef;
  readonly artifact: PrArtifact;
  readonly outdated: boolean;
  readonly expanded: boolean;
  readonly last: boolean;
  readonly deleting: boolean;
  readonly onToggle: () => void;
  readonly onDelete: (() => void) | null;
}) {
  const gt = useGT();
  const { artifact } = props;
  const facts = [artifact.format === "html" ? gt("HTML") : gt("Markdown"), artifact.author]
    .filter(Boolean)
    .join(" · ");
  return (
    <View className={props.last ? undefined : "border-b border-border-subtle"}>
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: props.expanded }}
          onPress={props.onToggle}
          className="min-h-13 min-w-0 flex-1 flex-row items-center gap-3 px-4 py-3 active:opacity-70"
        >
          <SymbolView
            name={artifact.format === "html" ? "chevron.left.forwardslash.chevron.right" : "doc.text"}
            size={18}
            tintColorClassName="accent-icon-muted"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-2">
              <Text className="shrink text-sm font-t3-medium" numberOfLines={2}>
                {artifact.name}
              </Text>
              {props.outdated ? (
                <View className="rounded-full bg-subtle px-2 py-0.5">
                  <Text className="text-2xs text-foreground-muted">{gt("Outdated")}</Text>
                </View>
              ) : null}
            </View>
            <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
              {facts}
              {artifact.updatedAt ? " · " : null}
              {artifact.updatedAt ? <RelativeTime timestamp={artifact.updatedAt} /> : null}
            </Text>
          </View>
          <SymbolView
            name={props.expanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
        {props.onDelete ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Delete artifact {name}", { name: artifact.name })}
            accessibilityState={{ disabled: props.deleting }}
            disabled={props.deleting}
            onPress={props.onDelete}
            className="size-11 items-center justify-center active:opacity-60 disabled:opacity-50"
          >
            <SymbolView name="trash" size={16} tintColorClassName="accent-icon-muted" />
          </Pressable>
        ) : null}
      </View>
      {props.expanded ? (
        <View className="px-4 pb-4">
          <ArtifactBody target={props.target} artifact={artifact} />
        </View>
      ) : null}
    </View>
  );
}

export function PullRequestArtifactsContent(props: {
  readonly params: PullRequestParams;
  readonly headSha: string | null;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const artifacts = solus.pullRequestArtifacts;
  const target = usePullRequestRef(props.params);
  const [wasShown, setWasShown] = useState(props.visible);
  if (props.visible && !wasShown) setWasShown(true);
  const query = useHostQuery(artifacts.lists, wasShown ? artifacts.listKey(target) : null);
  const connected = usePullRequestConnected(target.hostId);
  const mayWrite = useListened(solus.connections.changes, () =>
    solus.connections.may(target.hostId, "host.git.write"),
  );
  const [openNumber, setOpenNumber] = useState<number | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);
  const list = query.data;
  const error = query.error
    ? (errorDisplayMessage(query.error, messages) ?? query.error.message)
    : null;
  const confirmDelete = (artifact: PrArtifact) =>
    Dialog.confirm({
      title: gt("Delete artifact"),
      message: gt("GitHub cannot restore a deleted artifact."),
      confirmText: gt("Delete"),
      destructive: true,
      onConfirm: () => {
        setDeletingName(artifact.name);
        void artifacts
          .delete(target, artifact.name)
          .catch((failure) =>
            Dialog.alert(
              gt("Couldn't delete the artifact"),
              failure instanceof Error ? failure.message : String(failure),
            ),
          )
          .finally(() => setDeletingName(null));
      },
    });
  if (!wasShown) return null;
  if (list === null)
    return error ? (
      <EmptyState
        title={gt("Couldn't load the artifacts")}
        detail={error}
        actionLabel={gt("Retry")}
        onAction={query.refresh}
        variant="plain"
      />
    ) : (
      <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
    );
  return (
    <View className="w-full max-w-[760px] gap-3 self-center">
      {error ? (
        <Text selectable className="text-sm text-foreground-muted">
          {error}
        </Text>
      ) : null}
      {list.length === 0 ? (
        <Text className="py-6 text-sm text-foreground-muted">
          {gt("This pull request has no artifacts.")}
        </Text>
      ) : (
        <PullRequestCardGroup>
          {list.map((artifact, index) => (
            <ArtifactRow
              key={artifact.number}
              target={target}
              artifact={artifact}
              outdated={props.headSha !== null && prArtifactIsOutdated(artifact, props.headSha)}
              expanded={openNumber === artifact.number}
              last={index === list.length - 1}
              deleting={deletingName === artifact.name}
              onToggle={() =>
                setOpenNumber(openNumber === artifact.number ? null : artifact.number)
              }
              onDelete={
                artifact.isMine && connected && mayWrite ? () => confirmDelete(artifact) : null
              }
            />
          ))}
        </PullRequestCardGroup>
      )}
    </View>
  );
}
