import { useListened } from "@solus-mobile/app/app-context";
import {
  questionAttachmentDraftKey,
  questionAttachmentDraftPrefix,
} from "@solus-mobile/features/composer/question-attachments";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { PendingQuestion } from "@solus-mobile/features/conversation/lib/pending-requests";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { previewMarkdown, questionTakesAttachments } from "@solus/contracts/question-answer";
import { requestExpiryText } from "@solus/contracts/types";
import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@solus-mobile/lib/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { Plural, T, useGT, Var } from "gt-react-native";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { m } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { solus } from "../../runtime";
import { clearComposerDraft, getComposerDraftSnapshot, useComposerDraftsMatching } from "./composer-drafts";
import { questionAttachmentPreparations } from "./question-attachments";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { useIsHostOnline } from "./PendingApprovalCard";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";
import {
  isQuestionAnswerReady,
  questionAnswers,
  questionDraft,
  questionItemId,
  questionOptionValue,
  toggleQuestionChoice,
  typeQuestionRemark,
  type QuestionAttachmentState,
  type QuestionDraft,
} from "./session-requests";

export interface PendingUserInputCardProps {
  readonly store: ConversationStore;
  readonly question: PendingQuestion;
  readonly workspaceRoot: string | null;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopTurn?: (() => void) | undefined;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
}

const NO_ATTACHMENTS: QuestionAttachmentState = { count: 0, isBlocked: false };
const NO_DRAFTS: Readonly<Record<string, QuestionDraft>> = {};
const noSubscription = () => () => {};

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
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={props.markdown}
      textStyle={styles.nativeTextStyle}
      writingDirection={markdownProseDirection(props.markdown)}
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks
    />
  );
}

function useQuestionAttachments(store: ConversationStore, question: PendingQuestion) {
  const { controller } = store;
  const hostId = controller.hostId;
  const sessionId = controller.run.sessionId;
  const accountScope = useListened(solus.account.changes, solus.sessionCache.scope);
  const takesAttachments = questionTakesAttachments(question);
  const attachmentPrefix = takesAttachments ? questionAttachmentDraftPrefix(hostId, sessionId, accountScope) : null;
  const drafts = useComposerDraftsMatching(
    useCallback((key: string) => attachmentPrefix !== null && key.startsWith(attachmentPrefix), [attachmentPrefix]),
  );
  const facts = useHostConnection(solus.connections, hostId)?.facts;
  useEffect(() => {
    facts?.ensure("capabilities");
  }, [facts]);
  const hostCanUpload = useSyncExternalStore(
    useCallback((notify: () => void) => facts?.subscribe(notify) ?? noSubscription(), [facts]),
    () => facts?.value("capabilities")?.attachUpload === true,
  );
  const mayDrive = useListened(store.meta, () => controller.mayDrive);
  const canUpload = mayDrive && hostCanUpload;
  const itemIds = question.questions.map(questionItemId);
  const keyOf = (itemId: string) =>
    questionAttachmentDraftKey(hostId, sessionId, question.questionId, itemId, accountScope);
  const preparing = useListened(questionAttachmentPreparations.changes, () =>
    takesAttachments
      ? itemIds.filter((itemId) => questionAttachmentPreparations.isPreparing(keyOf(itemId))).join("\n")
      : "",
  );
  const preparingIds = preparing === "" ? [] : preparing.split("\n");
  return {
    itemIds,
    access: takesAttachments ? { accountScope, canUpload } : undefined,
    stateOf: (itemId: string): QuestionAttachmentState => {
      if (!takesAttachments) return NO_ATTACHMENTS;
      const key = keyOf(itemId);
      const count = drafts[key]?.attachments.length ?? 0;
      return { count, isBlocked: preparingIds.includes(itemId) || (count > 0 && !canUpload) };
    },
    isPreparing: () =>
      takesAttachments &&
      itemIds.some(
        (itemId) => questionAttachmentPreparations.isPreparing(keyOf(itemId)),
      ),
    upload: async () => {
      const paths: Record<string, string[]> = {};
      if (!takesAttachments) return paths;
      for (const itemId of itemIds) {
        const attachments = getComposerDraftSnapshot(keyOf(itemId)).attachments;
        if (attachments.length === 0) continue;
        const uploaded = await controller.uploadPickedFiles(
          attachments.map((attachment) => {
            if (!attachment.fileUri) throw new Error("The attached file is no longer on this device.");
            return {
              uri: attachment.fileUri,
              name: attachment.name,
              mimeType: attachment.mimeType,
              size: attachment.sizeBytes,
            };
          }),
        );
        paths[itemId] = uploaded.map((file) => file.hostPath);
      }
      return paths;
    },
    clear: () => {
      if (!takesAttachments) return;
      for (const itemId of itemIds) clearComposerDraft(keyOf(itemId));
    },
  };
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const { store, question } = props;
  const { controller } = store;
  const hostId = controller.hostId;
  const sessionId = controller.run.sessionId;
  const answers = controller.requestAnswers;
  const answer = useListened(answers.changes, () => answers.state(question.questionId));
  const mayApprove = useListened(store.meta, () => controller.mayApprove);
  const isHostOnline = useIsHostOnline(hostId);
  const attachments = useQuestionAttachments(store, question);
  const [held, setHeld] = useState<{
    readonly questionId: string;
    readonly drafts: Readonly<Record<string, QuestionDraft>>;
  }>({ questionId: question.questionId, drafts: NO_DRAFTS });
  const drafts = held.questionId === question.questionId ? held.drafts : NO_DRAFTS;
  const changeDraft = (itemId: string, change: (draft: QuestionDraft) => QuestionDraft) =>
    setHeld((current) => {
      const currentDrafts = current.questionId === question.questionId ? current.drafts : NO_DRAFTS;
      return {
        questionId: question.questionId,
        drafts: { ...currentDrafts, [itemId]: change(questionDraft(currentDrafts, itemId)) },
      };
    });
  const questionCount = question.questions.length;
  const isAnswering = answer?.phase === "answering";
  const isDismissible = question.responseMode === "message";
  const canAnswer = !question.expired && mayApprove && isHostOnline;
  const responseDisabled = !canAnswer || isAnswering;
  const isReady = isQuestionAnswerReady(question, drafts, attachments.stateOf);
  const respond = (dismiss: boolean) => {
    if (responseDisabled || (dismiss ? !isDismissible : !isReady)) return;
    if (!dismiss && attachments.isPreparing()) return;
    void controller
      .respondToQuestion(question.questionId, async () =>
        dismiss ? {} : questionAnswers(question, drafts, await attachments.upload()),
      )
      .then((sent) => {
        if (sent) attachments.clear();
      });
  };
  const setDirection = markdownProseDirection(
    question.questions
      .flatMap((item) => [
        item.header ?? item.question,
        item.question,
        ...item.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = () => {
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = props.onStopTurn ? (
    <ControlPill
      accessibilityLabel={gt("Stop", { $context: "verb, stops the thread" })}
      icon="stop.fill"
      variant="danger"
      className="h-9 w-9"
      onPress={props.onStopTurn}
    />
  ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center gap-2 rounded-full border border-border bg-card-alt py-1.5 pl-4 pr-1.5"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt(
          "{count, plural, one {Expand user input, {count} question} other {Expand user input, {count} questions}}",
          { count: questionCount },
        )}
        onPress={props.onToggleCollapsed}
        className="min-h-10 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
          <T>User input needed</T>
        </Text>
        <Text className="font-sans text-xs text-foreground-muted">
          <T>
            <Plural
              n={questionCount}
              one={
                <>
                  <Var>{questionCount}</Var> question
                </>
              }
              other={
                <>
                  <Var>{questionCount}</Var> questions
                </>
              }
            />
          </T>
        </Text>
        <View className="flex-1" />
        <SymbolView
          name="chevron.up"
          size={12}
          tintColorClassName={"accent-icon-subtle"}
          type="monochrome"
        />
      </Pressable>
      {stopButton}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      <View className="flex-row items-start gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Collapse user input")}
          onPress={props.onToggleCollapsed}
          className="flex-1 flex-row items-start gap-2"
        >
          <View className="flex-1 gap-2.5">
            <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
              <T>User input needed</T>
            </Text>
            <Text className="font-t3-bold text-lg text-foreground">
              <T>Fill in the pending answers</T>
            </Text>
          </View>
          <View className="h-8 w-8 items-center justify-center rounded-full bg-subtle-strong">
            <SymbolView
              name="chevron.down"
              size={13}
              tintColorClassName={"accent-icon-subtle"}
              type="monochrome"
            />
          </View>
        </Pressable>
        {stopButton}
      </View>
      <ScrollView
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {question.expired ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            {requestExpiryText(question.expired)}
          </Text>
        ) : null}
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
                  const description =
                    option.description !== option.label ? option.description : undefined;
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
                          changeDraft(itemId, (current) =>
                            toggleQuestionChoice(item, current, optionValue),
                          )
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
                  attachments.access?.accountScope,
                  hostId,
                  sessionId,
                  question.questionId,
                  itemId,
                ])}
                hostId={hostId}
                sessionId={sessionId}
                attachmentAccess={attachments.access}
                questionId={question.questionId}
                itemId={itemId}
                itemIds={attachments.itemIds}
                disabled={responseDisabled}
                value={draft.remark}
                onChangeText={(value) =>
                  changeDraft(itemId, (current) => typeQuestionRemark(current, value))
                }
                onInputFocusChange={props.onInputFocusChange}
              />
            </View>
          );
        })}
      </ScrollView>
      <Button
        label={gt("Submit answers")}
        loading={isAnswering && isReady}
        fullWidth
        tone={isReady ? "primary" : "secondary"}
        disabled={responseDisabled || !isReady}
        onPress={() => respond(false)}
      />
      {isDismissible ? (
        <Button
          label={gt("Dismiss without answering")}
          tone="text"
          disabled={responseDisabled}
          onPress={() => respond(true)}
        />
      ) : null}
      {answer?.phase === "failed" ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="font-sans text-xs text-danger-foreground"
        >
          {errorDisplayMessage(answer.error, m) ??
            gt("Could not send the answer. Check the host connection and try again.")}
        </Text>
      ) : null}
      {!question.expired && mayApprove && !isHostOnline ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>The host is offline. Reconnect to answer.</T>
        </Text>
      ) : null}
      {!mayApprove ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>This connection cannot submit answers.</T>
        </Text>
      ) : null}
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
