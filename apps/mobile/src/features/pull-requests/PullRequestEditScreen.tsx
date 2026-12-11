import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { GITHUB_TERMS } from "@solus-mobile/lib/source-control/github-links";
import {
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import {
  AppText as Text,
  AppTextInput as TextInput,
} from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { solus } from "../../runtime";
import { PullRequestSheetContent } from "./PullRequestSheetContent";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { usePullRequestAccess } from "./usePullRequestAccess";
import { usePullRequestDetail } from "./usePullRequestDetail";
import { m } from "../../i18n/messages";

export type PullRequestEditParams = PullRequestParams & {
  readonly field: "title" | "body";
};

const term = changeRequestTermKind(GITHUB_TERMS);

export function PullRequestEditScreen({
  route,
}: StaticScreenProps<PullRequestEditParams>) {
  const params = route.params;
  const navigation = useNavigation();
  const ref = usePullRequestRef(params);
  const detail = usePullRequestDetail(ref);
  const pr = detail.data?.overview.pullRequest ?? null;
  const { connected, canWrite, permissions } = usePullRequestAccess(
    ref.hostId,
    pr,
  );
  const gt = useGT();
  const original =
    params.field === "title" ? (pr?.title ?? null) : (pr?.body ?? null);
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? original ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const allowed = canWrite && permissions.canEditPullRequest;
  const readOnlyReason =
    !pr || allowed
      ? null
      : !connected
        ? gt("Reconnect to save changes.")
        : !canWrite
          ? gt(
              "This device isn't allowed to change source control on this environment.",
            )
          : gt(
              "You can't edit this {term, select, mr {merge request} cr {change request} other {pull request}}.",
              { term },
            );
  const unchanged = draft === null || draft === original;
  const invalid = params.field === "title" && value.trim().length === 0;
  const save = async () => {
    if (!allowed || unchanged || invalid || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const result = await settle(() =>
      solus.pullRequestActions.update(
        ref,
        params.field === "title" ? { title: value.trim() } : { body: value },
      ),
    );
    inFlight.current = false;
    setBusy(false);
    if (!result.ok) {
      setError(
        errorDisplayMessage(result.error, m) ??
          gt("The provider refused the change."),
      );
      return;
    }
    if (navigation.isFocused()) navigation.goBack();
  };
  const title =
    params.field === "title" ? gt("Edit title") : gt("Edit description");
  return (
    <PullRequestSheetContent
      busy={busy}
      title={title}
      subtitle={`#${params.number} · ${params.repository}`}
      footer={
        <Button
          fullWidth
          tone="contrast"
          label={busy ? gt("Saving…") : gt("Save")}
          loading={busy}
          disabled={!allowed || unchanged || invalid || original === null}
          onPress={() => void save()}
        />
      }
    >
      <TextInput
        multiline={params.field !== "title"}
        editable={!busy && original !== null}
        autoFocus
        accessibilityLabel={
          params.field === "title"
            ? gt(
                "{term, select, mr {Merge request} cr {Change request} other {Pull request}} title",
                { term },
              )
            : gt(
                "{term, select, mr {Merge request} cr {Change request} other {Pull request}} description",
                { term },
              )
        }
        placeholder={
          params.field === "title"
            ? gt("Title", { $context: "field placeholder" })
            : gt("Write in Markdown…")
        }
        placeholderTextColorClassName="accent-foreground-muted"
        maxLength={params.field === "title" ? 1024 : 65536}
        value={value}
        onChangeText={setDraft}
        returnKeyType={params.field === "title" ? "done" : undefined}
        onSubmitEditing={
          params.field === "title" ? () => void save() : undefined
        }
        className={
          params.field === "title"
            ? "min-h-12 rounded-[20px] bg-grouped-card px-4 text-base text-foreground"
            : "min-h-48 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        }
        style={
          params.field === "title" ? undefined : { textAlignVertical: "top" }
        }
      />
      {readOnlyReason ? (
        <Text className="text-xs text-foreground-muted">{readOnlyReason}</Text>
      ) : null}
      {error || detail.error ? (
        <Text selectable className="text-sm text-danger-foreground">
          {error ?? detail.error?.message}
        </Text>
      ) : null}
    </PullRequestSheetContent>
  );
}
