
import { phoneWheelNavigation, type createPhoneInteraction } from "./phone-interaction";

export function bindPhoneTrackpad(
  canvas: Pick<
    HTMLCanvasElement,
    "addEventListener" | "removeEventListener" | "getBoundingClientRect"
  >,
  interaction: Pick<ReturnType<typeof createPhoneInteraction>, "navigate" | "endWheel">,
) {
  let orbitActive = false;
  let orbitTimer: ReturnType<typeof setTimeout> | null = null;
  const endOrbit = () => {
    if (orbitTimer) clearTimeout(orbitTimer);
    orbitTimer = null;
    if (!orbitActive) return;
    orbitActive = false;
    interaction.endWheel();
  };
  const consume = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const wheel = (event: WheelEvent) => {
    consume(event);
    if (event.ctrlKey) {
      endOrbit();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const navigation = phoneWheelNavigation({
      width: rect.width,
      height: rect.height,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      ctrlKey: event.ctrlKey,
    });
    if (navigation && interaction.navigate(navigation)) {
      orbitActive = true;
      if (orbitTimer) clearTimeout(orbitTimer);
      orbitTimer = setTimeout(endOrbit, 1200);
    }
  };
  const gesture = (event: Event) => {
    consume(event);
    endOrbit();
  };
  canvas.addEventListener("wheel", wheel, { passive: false });
  canvas.addEventListener("gesturestart", gesture, { passive: false });
  canvas.addEventListener("gesturechange", consume, { passive: false });
  canvas.addEventListener("gestureend", consume, { passive: false });
  return {
    endOrbit,
    cancel: endOrbit,
    dispose() {
      canvas.removeEventListener("wheel", wheel);
      canvas.removeEventListener("gesturestart", gesture);
      canvas.removeEventListener("gesturechange", consume);
      canvas.removeEventListener("gestureend", consume);
      endOrbit();
    },
  };
}
