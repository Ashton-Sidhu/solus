import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";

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
  // Solus: the pasted files the editor already wrote, so their placeholders show the image.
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
  return {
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
    pasteImages: (uris: ReadonlyArray<string>, reservedCount = 0) => {
      if (pendingCount.current === 0) failed.current = false;
      pendingCount.current += 1;
      if (uris.length !== reservedCount) {
        setPreparingImageCount((count) => count + uris.length - reservedCount);
      }
      setPreparingImageUris((current) => [...current, ...uris]);
      let preparing = true;
      const finishPreparation = () => {
        if (!preparing) return;
        preparing = false;
        setPreparingImageCount((count) => count - uris.length);
        setPreparingImageUris((current) => current.filter((uri) => !uris.includes(uri)));
      };
      const finish = (success: boolean) => {
        finishPreparation();
        if (!success) failed.current = true;
        pendingCount.current -= 1;
        if (pendingCount.current === 0) {
          const held = heldSend.current;
          heldSend.current = null;
          if (held && !failed.current) setReleasedSend(held);
        }
      };
      return props.onPasteImages(uris, finishPreparation).then(finish, (error: unknown) => {
        finish(false);
        throw error;
      });
    },
  };
}
