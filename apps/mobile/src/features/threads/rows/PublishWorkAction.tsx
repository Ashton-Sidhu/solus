import { useSessionRow } from "@solus-mobile/app/use-session-list";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { linkedPrSortPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { useListened } from "@solus-mobile/app/app-context";
import { prArtifactNameError, prArtifactNameFrom } from "@solus/contracts/pr-artifacts";
import type { WorkType } from "@solus/contracts/types";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListSection } from "../../../components/ui/ListSection";
import { OverlayPortal } from "../../../components/ui/OverlayPortal";
import { Sheet } from "../../../components/ui/Sheet";
import { Toast } from "../../../components/ui/Toast";
import { useBarInset } from "../../../components/ui/useBarInset";
import { solus } from "../../../runtime";
import { linkedPullRequestKey, useLinkedPullRequestLines } from "../LinkedPullRequestList";
import { useFeedRowScope } from "./feed-row-scope";

const PUBLISHED_NOTICE_MS = 5000;

interface Published {
  readonly number: number;
  readonly blockedCount: number;
}

function PublishWorkSheet(props: {
  readonly workId: string;
  readonly title: string;
  readonly onClose: () => void;
  readonly onPublished: (published: Published) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { hostId, sessionId } = useFeedRowScope();
  const row = useSessionRow(solus.sessionList, threadKey(hostId, sessionId));
  const sort = useDevicePreference(solus.devicePreferences, linkedPrSortPreference) ?? "updated";
  const { items: links } = useLinkedPullRequestLines(hostId, row?.pullRequests, sort);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const link =
    links.find((candidate) => linkedPullRequestKey(candidate) === chosenKey) ??
    (links.length === 1 ? links[0] : undefined);
  const [name, setName] = useState(() => prArtifactNameFrom(props.title));
  const nameError = prArtifactNameError(name);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publish = () => {
    if (!link || nameError !== null || publishing) return;
    setPublishing(true);
    setError(null);
    void solus.pullRequestArtifacts
      .publishWork(
        { hostId, projectPath: link.repository, number: link.number },
        { workId: props.workId, name: name.trim() },
      )
      .then(
        (published) =>
          props.onPublished({
            number: link.number,
            blockedCount: published.blockedResources.length,
          }),
        (failure) => {
          setError(failure instanceof Error ? failure.message : String(failure));
          setPublishing(false);
        },
      );
  };
  return (
    <Sheet
      title={gt("Publish to pull request")}
      onClose={props.onClose}
      dismissDisabled={publishing}
    >
      <ScrollView
        nestedScrollEnabled
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        {links.length === 0 ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            {gt("No pull request is linked to this session.")}
          </Text>
        ) : (
          <>
            <ListSection title={gt("Pull request")}>
              {links.map((candidate, index) => (
                <ListChoiceRow
                  key={linkedPullRequestKey(candidate)}
                  label={`#${candidate.number} ${candidate.snapshot?.title ?? candidate.title}`}
                  description={candidate.repository}
                  selected={candidate === link}
                  separated={index > 0}
                  disabled={publishing}
                  onPress={() => setChosenKey(linkedPullRequestKey(candidate))}
                />
              ))}
            </ListSection>
            <View className="gap-2">
              <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
                {gt("Name")}
              </Text>
              <TextInput
                accessibilityLabel={gt("Name")}
                value={name}
                onChangeText={setName}
                editable={!publishing}
                autoCorrect={false}
                autoCapitalize="none"
                spellCheck={false}
              />
              {nameError ? (
                <Text className="px-2 font-sans text-xs text-danger-foreground">{nameError}</Text>
              ) : null}
            </View>
            {error ? (
              <Text
                selectable
                accessibilityRole="alert"
                className="font-sans text-sm leading-5 text-danger-foreground"
              >
                {error}
              </Text>
            ) : null}
            <Button
              label={gt("Publish")}
              tone="primary"
              fullWidth
              loading={publishing}
              disabled={publishing || !link || nameError !== null}
              onPress={publish}
            />
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

function PublishedNotice(props: { readonly published: Published; readonly onDismiss: () => void }) {
  const gt = useGT();
  const top = useBarInset() + 8;
  const { number, blockedCount } = props.published;
  return (
    <OverlayPortal>
      <View className="absolute inset-x-3 z-[100]" style={{ top }} pointerEvents="box-none">
        <Toast
          message={gt("Published to #{number}", { number })}
          description={
            blockedCount > 0
              ? gt(
                  "{count, plural, one {GitHub does not load {count} network resource that the page names.} other {GitHub does not load {count} network resources that the page names.}}",
                  { count: blockedCount },
                )
              : undefined
          }
          tone={blockedCount > 0 ? "warning" : "success"}
          onDismiss={props.onDismiss}
        />
      </View>
    </OverlayPortal>
  );
}

export function PublishWorkAction(props: {
  readonly workId: string;
  readonly workType: WorkType;
  readonly title: string;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const { hostId } = useFeedRowScope();
  const mayWrite = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.git.write"),
  );
  const [open, setOpen] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  useEffect(() => {
    if (published === null || published.blockedCount > 0) return;
    const timer = setTimeout(() => setPublished(null), PUBLISHED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [published]);
  if (!mayWrite || !props.workId || props.workType === "slides") return null;
  const label = gt("Publish to pull request");
  return (
    <>
      {props.compact ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          hitSlop={8}
          className="h-7 w-7 items-center justify-center rounded-full border border-border/60 bg-card/80"
          onPress={() => setOpen(true)}
        >
          <SymbolView
            name="square.and.arrow.up"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      ) : (
        <View className="flex-row">
          <Chip label={label} icon="square.and.arrow.up" onPress={() => setOpen(true)} />
        </View>
      )}
      {open ? (
        <PublishWorkSheet
          workId={props.workId}
          title={props.title}
          onClose={() => setOpen(false)}
          onPublished={(next) => {
            setOpen(false);
            setPublished(next);
          }}
        />
      ) : null}
      {published ? (
        <PublishedNotice published={published} onDismiss={() => setPublished(null)} />
      ) : null}
    </>
  );
}
