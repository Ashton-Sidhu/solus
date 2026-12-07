export interface ThreadWorkGroupScrollPosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly scrollOffset: number;
}

export function resolveThreadWorkGroupInitialScroll(
  rows: ReadonlyArray<{ readonly id: string }>,
  position: ThreadWorkGroupScrollPosition | undefined,
) {
  const index = position ? rows.findIndex((row) => row.id === position.rowId) : -1;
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

const SUBMITTED_ROW_MAX_FRAMES = 12;
const SUBMITTED_ROW_FRAME_TIMEOUT_MS = 24;

export function afterSubmittedRowLands(input: {
  readonly isLaidOut: () => boolean;
  readonly nextFrame: (callback: () => void) => void;
  readonly isCurrent: () => boolean;
  readonly run: () => void;
}) {
  if (!input.isCurrent()) return;
  let frames = 0;
  let landed = input.isLaidOut();
  let completed = false;
  const finish = () => {
    if (completed || !input.isCurrent()) return;
    completed = true;
    input.run();
  };
  const schedule = (callback: () => void) => {
    let fired = false;
    const invoke = () => {
      if (fired) return;
      fired = true;
      clearTimeout(fallback);
      callback();
    };
    const fallback = setTimeout(invoke, SUBMITTED_ROW_FRAME_TIMEOUT_MS);
    input.nextFrame(invoke);
  };
  const tick = () => {
    if (completed || !input.isCurrent()) return;
    if (landed || frames >= SUBMITTED_ROW_MAX_FRAMES) {
      finish();
      return;
    }
    landed = input.isLaidOut();
    frames++;
    schedule(tick);
  };
  schedule(tick);
}
