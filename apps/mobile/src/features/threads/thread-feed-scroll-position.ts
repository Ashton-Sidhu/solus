export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  itemIds: readonly string[],
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? itemIds.indexOf(position.rowId) : -1;
  return index >= 0 && position ? { index, viewOffset: -position.offsetWithinRow } : undefined;
}

export function resolveThreadFeedSubmissionAnchor<AnchorId>(input: {
  readonly currentAnchorMessageId: AnchorId | null;
  readonly submittedMessageId: AnchorId;
  readonly hasStartedTurn: boolean;
  readonly hasUserMessage: boolean;
  readonly queuedMessageCount: number;
  readonly deliveryDeferred: boolean;
}): AnchorId | null {
  if (input.currentAnchorMessageId !== null) {
    return input.currentAnchorMessageId;
  }

  if (input.deliveryDeferred || input.hasStartedTurn || input.hasUserMessage) {
    return null;
  }

  return input.queuedMessageCount > 0 ? null : input.submittedMessageId;
}

const SUBMITTED_ROW_MAX_FRAMES = 3;
const SUBMITTED_ROW_TIMEOUT_MS = 72;

export function afterSubmittedRowLands(input: {
  readonly isLaidOut: () => boolean;
  readonly nextFrame: (callback: () => void) => void;
  readonly isCurrent: () => boolean;
  readonly run: () => void;
}) {
  if (!input.isCurrent()) return;
  let frames = 0;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    if (input.isCurrent()) input.run();
  };
  const timeout = setTimeout(finish, SUBMITTED_ROW_TIMEOUT_MS);
  const tick = () => {
    if (finished) return;
    frames++;
    if (!input.isCurrent() || frames >= SUBMITTED_ROW_MAX_FRAMES || input.isLaidOut()) {
      finish();
      return;
    }
    input.nextFrame(tick);
  };
  input.nextFrame(tick);
}
