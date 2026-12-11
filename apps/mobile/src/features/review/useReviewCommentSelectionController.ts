import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import type { NativeSyntheticEvent } from "react-native";
import { useNavigation } from "@react-navigation/native";

import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  buildReviewCommentTarget,
  clearReviewCommentTarget,
  completeReviewCommentRange,
  formatReviewSelectedRangeLabel,
  reviewCommentRangeText,
  getSelectedReviewCommentLines,
  nextReviewSheetId,
  reviewCommentSelectionScope,
  setReviewCommentTarget,
  startReviewCommentRange,
  useReviewCommentSelection,
} from "./reviewCommentSelection";
import type { NativeReviewDiffData } from "./nativeReviewDiffAdapter";
import type { ReviewSectionItem } from "./reviewModel";

export function useReviewCommentSelectionController(input: {
  readonly draftKey?: string;
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly selectedSection: ReviewSectionItem | null;
  readonly diff: string | null;
  readonly nativeReviewDiffData: NativeReviewDiffData;
}) {
  const { diff, environmentId, nativeReviewDiffData, selectedSection, threadId } = input;
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const [sheetId] = useState(nextReviewSheetId);
  const scope = reviewCommentSelectionScope(
    sheetId,
    environmentId && threadId ? scopedThreadKey(environmentId, threadId) : null,
    selectedSection === null
      ? null
      : {
          id: selectedSection.id,
          content: diff,
        },
  );
  const { target: activeCommentTarget, pending: pendingRange } = useReviewCommentSelection(scope);
  const hasRangeTarget =
    activeCommentTarget !== null && activeCommentTarget.startIndex !== activeCommentTarget.endIndex;

  const openReviewCommentSheet = () => {
    if (!environmentId || !threadId) {
      return;
    }

    navigation.navigate("ThreadReviewComment", {
      ...(input.draftKey && { draftKey: input.draftKey }),
      environmentId,
      threadId,
    });
  };

  const selectedRowIds = hasRangeTarget
    ? getSelectedReviewCommentLines(activeCommentTarget).flatMap((line) => {
        const rowId = nativeReviewDiffData.rowIdByCommentLineId.get(line.id);
        return rowId ? [rowId] : [];
      })
    : pendingRange
      ? [pendingRange.rowId]
      : [];

  const selectionAction = hasRangeTarget
    ? {
        title: gt("Comment on {range}", {
          range: reviewCommentRangeText(
            formatReviewSelectedRangeLabel(activeCommentTarget),
            messages,
          ),
        }),
        onOpenComment: openReviewCommentSheet,
      }
    : pendingRange
      ? { title: gt("Select range end"), onOpenComment: null }
      : null;

  const onPressLine = (
    event: NativeSyntheticEvent<{
      readonly rowId?: string;
      readonly gesture?: "tap" | "longPress";
    }>,
  ) => {
    if (!selectedSection || scope === null) {
      return;
    }

    const { rowId, gesture } = event.nativeEvent;
    if (!rowId) {
      return;
    }

    const target = nativeReviewDiffData.commentTargetsByRowId.get(rowId);
    if (!target) {
      return;
    }

    if (gesture === "longPress") {
      startReviewCommentRange(scope, {
        sectionId: selectedSection.id,
        sectionTitle: selectedSection.title,
        filePath: target.filePath,
        lines: target.lines,
        lineIndex: target.lineIndex,
        rowId,
      });
      return;
    }

    if (pendingRange && pendingRange.filePath === target.filePath) {
      completeReviewCommentRange(
        scope,
        buildReviewCommentTarget(pendingRange, pendingRange.lineIndex, target.lineIndex),
      );
      return;
    }

    setReviewCommentTarget(scope, {
      sectionTitle: selectedSection.title,
      sectionId: selectedSection.id,
      filePath: target.filePath,
      lines: target.lines,
      startIndex: target.lineIndex,
      endIndex: target.lineIndex,
    });
    openReviewCommentSheet();
  };

  return {
    selectedRowIds,
    selectionAction,
    onPressLine,
    clearSelection: clearReviewCommentTarget,
  };
}
