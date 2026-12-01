import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";

export type PickComposerMedia = (
  onImagesSelected: (uris: readonly string[]) => void,
) => Promise<boolean>;

export function useSubmitAfterNativeImages(props: {
  readonly draftKey: string;
  readonly readResetGeneration: () => number;
  readonly blocked: boolean;
  readonly onPasteImages: (uris: ReadonlyArray<string>, onPreviewReady: () => void) => Promise<boolean>;
  readonly onSubmit: (followUp?: ActiveTurnComposerAction) => void;
}) {
  type HeldSend = {
    readonly draftKey: string;
    readonly generation: number;
    readonly followUp?: ActiveTurnComposerAction;
  };
  const [preparingImageCount, setPreparingImageCount] = useState(0);
  // Local files give the preparation tiles something to show before conversion finishes.
  const [preparingImageUris, setPreparingImageUris] = useState<ReadonlyArray<string>>([]);
  const pendingCount = useRef(0);
  const failed = useRef(false);
  const heldSend = useRef<HeldSend | null>(null);
  const [releasedSend, setReleasedSend] = useState<HeldSend | null>(null);
  const consumedSend = useRef<HeldSend | null>(null);
  const sendReleased = useEffectEvent((held: HeldSend) => {
    if (held.draftKey === props.draftKey && held.generation === props.readResetGeneration()) {
      props.onSubmit(held.followUp);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- submits from the render where the native images joined the draft
  useEffect(() => {
    if (!releasedSend || props.blocked || consumedSend.current === releasedSend) return;
    consumedSend.current = releasedSend;
    sendReleased(releasedSend);
  }, [releasedSend, props.blocked]);
  function beginPreparation(uris: readonly string[], reservedCount: number) {
    if (pendingCount.current === 0) failed.current = false;
    pendingCount.current += 1;
    if (uris.length !== reservedCount) {
      setPreparingImageCount((count) => count + uris.length - reservedCount);
    }
    setPreparingImageUris((current) => [...current, ...uris]);
    let preparing = true;
    const finishPreview = () => {
      if (!preparing) return;
      preparing = false;
      setPreparingImageCount((count) => count - uris.length);
      setPreparingImageUris((current) => current.filter((uri) => !uris.includes(uri)));
    };
    return {
      finishPreview,
      finish(success: boolean) {
        finishPreview();
        if (!success) failed.current = true;
        pendingCount.current -= 1;
        if (pendingCount.current === 0) {
          const held = heldSend.current;
          heldSend.current = null;
          if (held && !failed.current) setReleasedSend(held);
        }
      },
    };
  }

  return {
    hasPendingImages: () => pendingCount.current > 0,
    preparingImageCount,
    preparingImageUris,
    adjustImageReservations: (delta: number) => setPreparingImageCount((count) => count + delta),
    deferSend: (followUp?: ActiveTurnComposerAction) => {
      if (pendingCount.current === 0) return false;
      heldSend.current = {
        draftKey: props.draftKey,
        generation: props.readResetGeneration(),
        followUp,
      };
      return true;
    },
    pickMedia: async (pick: PickComposerMedia) => {
      let preparation: ReturnType<typeof beginPreparation> | undefined;
      try {
        const success = await pick((uris) => { preparation = beginPreparation(uris, 0); });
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
