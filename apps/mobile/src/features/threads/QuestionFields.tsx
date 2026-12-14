import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { previewMarkdown } from "@solus/contracts/question-answer";
import { useState, type ComponentProps } from "react";
import { Platform, Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import {
  questionDraft,
  questionItemId,
  questionOptionValue,
  toggleQuestionChoice,
  typeQuestionRemark,
  type QuestionDraft,
} from "./session-requests";
import { QuestionAttachments } from "./QuestionAttachments";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@solus-mobile/lib/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";

const NO_DRAFTS: Readonly<Record<string, QuestionDraft>> = {};

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly hostId: string;
  readonly sessionId: string;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
}) {
  const styles = useMarkdownPreviewStyles();
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(props.workspaceRoot, link.path);
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: props.hostId,
      threadId: props.sessionId,
      path: fileRoutePathSegments(resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path),
      line: link.line ? String(link.line) : undefined,
    });
  };
  return (
    <SelectableMarkdownText
      markdown={props.markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(props.markdown)}
      textAlign={Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"}
      onLinkPress={openLink}
      preserveSoftBreaks
    />
  );
}

export function useQuestionDrafts(questionId: string, initial = NO_DRAFTS) {
  const [held, setHeld] = useState<{
    readonly questionId: string;
    readonly drafts: Readonly<Record<string, QuestionDraft>>;
  }>({ questionId, drafts: initial });
  const drafts = held.questionId === questionId ? held.drafts : initial;
  const changeDraft = (itemId: string, change: (draft: QuestionDraft) => QuestionDraft) =>
    setHeld((current) => {
      const currentDrafts = current.questionId === questionId ? current.drafts : initial;
      return {
        questionId,
        drafts: { ...currentDrafts, [itemId]: change(questionDraft(currentDrafts, itemId)) },
      };
    });
  return { drafts, changeDraft };
}

export function QuestionFields(
  props: ReturnType<typeof useQuestionDrafts> & {
    question: PendingQuestion;
    hostId: string;
    sessionId: string;
    workspaceRoot: string | null;
    responseDisabled: boolean;
    attachmentAccess?: ComponentProps<typeof QuestionAttachments>["attachmentAccess"];
    onInputFocusChange?: ((focused: boolean) => void) | undefined;
  },
) {
  const { question, hostId, sessionId, responseDisabled, drafts, changeDraft } = props;
  const itemIds = question.questions.map(questionItemId);
  const setDirection = markdownProseDirection(
    question.questions
      .flatMap((item) => [
        item.header ?? item.question,
        item.question,
        ...item.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  return (
    <>
      {question.questions.map((item) => {
        const itemId = questionItemId(item);
        const draft = questionDraft(drafts, itemId);
        const header = item.header ?? item.question;
        return (
          <View key={itemId} className="gap-2 pt-1">
            <Text
              className="font-t3-bold text-xs uppercase tracking-[1px] text-foreground-muted"
              style={proseDirectionStyle(header, setDirection)}
            >
              {header}
            </Text>
            <QuestionText
              markdown={item.question}
              hostId={hostId}
              sessionId={sessionId}
              workspaceRoot={props.workspaceRoot}
              setDirection={setDirection}
            />
            <View className="gap-2">
              {item.options.map((option) => {
                const optionValue = questionOptionValue(option);
                const selected = draft.chosen.includes(optionValue);
                const description = option.description !== option.label ? option.description : undefined;
                return (
                  <View key={optionValue} className="gap-1.5">
                    <Pressable
                      accessibilityRole={item.multiSelect ? "checkbox" : "radio"}
                      accessibilityState={{ checked: selected, disabled: responseDisabled }}
                      disabled={responseDisabled}
                      className={cn(
                        "min-h-12 w-full rounded-2xl border px-3.5 py-3",
                        selected ? "border-primary bg-primary/10" : "border-border bg-input",
                      )}
                      onPress={() =>
                        changeDraft(itemId, (current) => toggleQuestionChoice(item, current, optionValue))
                      }
                    >
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text
                          className={cn(
                            "font-t3-bold text-sm",
                            selected ? "text-foreground" : "text-foreground-secondary",
                          )}
                          style={proseDirectionStyle(option.label, setDirection)}
                        >
                          {option.label}
                        </Text>
                        {description ? (
                          <Text
                            className="font-sans text-sm leading-5 text-foreground-muted"
                            style={proseDirectionStyle(description, setDirection)}
                          >
                            {description}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {option.preview ? (
                      <View className="px-3.5">
                        <QuestionText
                          markdown={previewMarkdown(option.preview)}
                          hostId={hostId}
                          sessionId={sessionId}
                          workspaceRoot={props.workspaceRoot}
                          setDirection={setDirection}
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
            <QuestionAttachments
              key={JSON.stringify([
                props.attachmentAccess?.accountScope,
                hostId,
                sessionId,
                question.questionId,
                itemId,
              ])}
              hostId={hostId}
              sessionId={sessionId}
              attachmentAccess={props.attachmentAccess}
              questionId={question.questionId}
              itemId={itemId}
              itemIds={itemIds}
              disabled={responseDisabled}
              value={draft.remark}
              onChangeText={(value) => changeDraft(itemId, (current) => typeQuestionRemark(current, value))}
              onInputFocusChange={props.onInputFocusChange}
            />
          </View>
        );
      })}
    </>
  );
}
