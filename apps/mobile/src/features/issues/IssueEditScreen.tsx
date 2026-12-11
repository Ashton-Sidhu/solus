import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { settle } from "@solus-mobile/lib/settle";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { solus } from "../../runtime";
import { PullRequestSheetContent } from "../pull-requests/PullRequestSheetContent";
import { issueOf, type IssueParams } from "./issueParams";
import { issueCommandError, useIssueAccess } from "./issuePresentation";

type IssueEditParams = IssueParams & { readonly field: "title" | "body" };

export function IssueEditScreen({ route }: StaticScreenProps<IssueEditParams>) {
  const params = route.params;
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { hostId, taskId, target } = issueOf(params);
  const query = useHostQuery(solus.issueRecords.issue, solus.issueRecords.issue.key(hostId, target));
  const view = query.data;
  const task = view?.details.task ?? null;
  const held = useIssueAccess(hostId, view);
  const isTitle = params.field === "title";
  const original = task ? (isTitle ? task.title : task.body) : null;
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? original ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const allowed = held?.access[params.field] === true;
  const unchanged = draft === null || draft === original;
  const invalid = isTitle && value.trim().length === 0;
  const loadError = query.error
    ? (errorDisplayMessage(query.error, messages) ?? gt("Couldn't load this issue"))
    : null;
  const save = async () => {
    if (!allowed || unchanged || invalid || inFlight.current || taskId === null) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const saved = await settle(() =>
      solus.issueRecords.update(hostId, taskId, isTitle ? { title: value.trim() } : { body: value }),
    );
    inFlight.current = false;
    setBusy(false);
    if (!saved.ok) {
      setError(issueCommandError(saved.error, messages));
      return;
    }
    navigation.goBack();
  };
  return (
    <PullRequestSheetContent
      busy={busy}
      title={isTitle ? gt("Edit title") : gt("Edit description")}
      subtitle={task?.reference ?? gt("Issue")}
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
        multiline={!isTitle}
        editable={allowed && !busy && original !== null}
        autoFocus
        accessibilityLabel={isTitle ? gt("Issue title") : gt("Issue description")}
        placeholder={
          isTitle ? gt("Title", { $context: "issue title field" }) : gt("Write in Markdown…")
        }
        placeholderTextColorClassName="accent-foreground-muted"
        maxLength={isTitle ? 1024 : 65536}
        value={value}
        onChangeText={setDraft}
        returnKeyType={isTitle ? "done" : undefined}
        onSubmitEditing={isTitle ? () => void save() : undefined}
        className={
          isTitle
            ? "min-h-12 rounded-[20px] bg-grouped-card px-4 text-base text-foreground"
            : "min-h-48 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        }
        style={isTitle ? undefined : { textAlignVertical: "top" }}
      />
      {view && !allowed ? (
        <Text className="text-xs text-foreground-muted">
          {held?.blocked ?? gt("You can't edit this issue.")}
        </Text>
      ) : null}
      {error || loadError ? (
        <Text selectable className="text-sm text-danger-foreground">
          {error ?? loadError}
        </Text>
      ) : null}
    </PullRequestSheetContent>
  );
}
