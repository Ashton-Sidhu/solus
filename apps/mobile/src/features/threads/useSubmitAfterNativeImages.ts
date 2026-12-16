import type { ComposerMediaSource } from "../../lib/composerMediaLibrary";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ActiveTurnComposerAction } from "@solus-mobile/lib/client/state/composerDispatch";

export type PickComposerMedia = (
  source: ComposerMediaSource,
  onImagesSelected: (uris: readonly string[]) => void,
  onPreviewReady?: () => void,
) => Promise<boolean>;

export function useSubmitAfterNativeImages(props: {
  readonly draftKey: string;
  readonly readResetGeneration: () => number;
  readonly blocked: boolean;
  readonly hidden?: boolean;
  readonly onPasteImages: (uris: ReadonlyArray<string>, onPreviewReady: () => void) => Promise<boolean>;
  readonly onSubmit: (followUp?: ActiveTurnComposerAction, advance?: boolean, dictated?: boolean) => void;
}) {
  type HeldSend = {
    readonly draftKey: string;
    readonly generation: number;
    readonly followUp?: ActiveTurnComposerAction;
    readonly advance: boolean;
    readonly dictated: boolean;
  };
  const [preparingImageCount, setPreparingImageCount] = useState(0);
  const [preparingEntries, setPreparingEntries] = useState<
    ReadonlyArray<{ readonly batchId: number; readonly uri: string }>
  >([]);
  const nextBatchId = useRef(0);
  const generation = props.readResetGeneration();
  const draftVersion = useRef(0);
  const pendingCount = useRef(0);
  const reservations = useRef(0);
  const failed = useRef(false);
  const [waitingForVoice, setWaitingForVoice] = useState(false);
  const transcribing = useRef(false);
  const heldSend = useRef<HeldSend | null>(null);
  const [releasedSend, setReleasedSend] = useState<HeldSend | null>(null);
  const consumedSend = useRef<HeldSend | null>(null);
  const sendReleased = useEffectEvent((held: HeldSend) => {
    if (held.draftKey === props.draftKey && held.generation === props.readResetGeneration()) {
      if (!props.hidden && !props.blocked) props.onSubmit(held.followUp, held.advance, held.dictated);
    }
  });
  useEffect(() => {
    if (!releasedSend || consumedSend.current === releasedSend) return;
    if (props.blocked && !releasedSend.dictated) return;
    consumedSend.current = releasedSend;
    sendReleased(releasedSend);
  }, [releasedSend, props.blocked]);

  function cancelSend() {
    heldSend.current = null;
    transcribing.current = false;
    setWaitingForVoice(false);
  }

  useLayoutEffect(() => {
    draftVersion.current++;
    pendingCount.current = 0;
    reservations.current = 0;
    setPreparingImageCount(0);
    setPreparingEntries((entries) => entries.length ? [] : entries);
    cancelSend();
  }, [props.draftKey, generation]);

  useLayoutEffect(() => {
    if (props.hidden) cancelSend();
  }, [props.hidden]);

  function releaseSend() {
    const held = heldSend.current;
    if (!held || pendingCount.current || reservations.current || transcribing.current) return;
    cancelSend();
    if (!failed.current) setReleasedSend(held);
  }

  function beginPreparation(uris: readonly string[], reservedCount: number) {
    if (!pendingCount.current && !reservations.current) failed.current = false;
    reservations.current = Math.max(0, reservations.current - reservedCount);
    if (reservedCount > uris.length) failed.current = true;
    pendingCount.current += 1;
    const version = draftVersion.current;
    const batchId = ++nextBatchId.current;
    if (uris.length !== reservedCount) {
      setPreparingImageCount((count) => count + uris.length - reservedCount);
    }
    setPreparingEntries((current) => [
      ...current,
      ...uris.map((uri) => ({ batchId, uri })),
    ]);
    let preparing = true;
    const finishPreview = () => {
      if (!preparing || draftVersion.current !== version) return;
      preparing = false;
      setPreparingImageCount((count) => Math.max(0, count - uris.length));
      setPreparingEntries((current) => current.filter((entry) => entry.batchId !== batchId));
    };
    return {
      finishPreview,
      finish(success: boolean) {
        if (draftVersion.current !== version) return;
        finishPreview();
        if (!success) failed.current = true;
        pendingCount.current -= 1;
        releaseSend();
      },
    };
  }

  return {
    waitingForVoice,
    cancelSend,
    hasPendingImages: () => pendingCount.current > 0 || reservations.current > 0,
    preparingImageCount,
    preparingImageUris: preparingEntries.map((entry) => entry.uri),
    adjustImageReservations: (delta: number) => {
      if (!pendingCount.current && !reservations.current) failed.current = false;
      reservations.current = Math.max(0, reservations.current + delta);
      setPreparingImageCount((count) => Math.max(0, count + delta));
      if (delta < 0) {
        failed.current = true;
        releaseSend();
      }
    },
    deferSend: (followUp?: ActiveTurnComposerAction, advance = false, voice?: () => Promise<boolean>) => {
      if (heldSend.current?.dictated) return true;
      if (!voice && !pendingCount.current && !reservations.current) return false;
      const held = {
        advance,
        dictated: !!voice,
        draftKey: props.draftKey,
        generation: props.readResetGeneration(),
        followUp,
      };
      heldSend.current = held;
      if (voice) {
        if (!pendingCount.current && !reservations.current) failed.current = false;
        setWaitingForVoice(true);
        transcribing.current = true;
        void voice().then((committed) => {
          if (heldSend.current !== held) return;
          transcribing.current = false;
          if (committed) releaseSend();
          else cancelSend();
        });
      }
      return true;
    },
    pickMedia: async (pick: PickComposerMedia, source: ComposerMediaSource) => {
      const version = draftVersion.current;
      let preparation: ReturnType<typeof beginPreparation> | undefined;
      try {
        const success = await pick(
          source,
          (uris) => { if (draftVersion.current === version) preparation = beginPreparation(uris, 0); },
          () => { preparation?.finishPreview(); },
        );
        preparation?.finish(success);
      } catch (error) {
        preparation?.finish(false);
        throw error;
      }
    },
    pasteImages: (uris: ReadonlyArray<string>, reservedCount = 0) => {
      const preparation = beginPreparation(uris, reservedCount);
      return props.onPasteImages(uris, preparation.finishPreview).then(preparation.finish, (error: unknown) => {
        preparation.finish(false);
        throw error;
      });
    },
  };
}
