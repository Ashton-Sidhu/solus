import { useSyncExternalStore } from "react";
import { KeyboardController, KeyboardEvents } from "react-native-keyboard-controller";

const KEYBOARD_STATE_EVENTS = ["keyboardWillShow", "keyboardDidShow", "keyboardDidHide"] as const;
export function subscribeKeyboardState(onChange: () => void) {
  const subscriptions = KEYBOARD_STATE_EVENTS.map((event) =>
    KeyboardEvents.addListener(event, onChange),
  );
  return () => {
    for (const subscription of subscriptions) subscription.remove();
  };
}
function subscribeNoKeyboardState() {
  return () => {};
}
export const readKeyboardHeight = () => KeyboardController.state().height;
let lastShownKeyboardHeight = 0;
KeyboardEvents.addListener("keyboardDidShow", (event) => {
  if (event.height > 0) lastShownKeyboardHeight = event.height;
});
export const readLastShownKeyboardHeight = () => lastShownKeyboardHeight;
export function useKeyboardStateWhile<T extends number | boolean>(
  active: boolean,
  read: () => T,
  idle: T,
): T {
  return useSyncExternalStore(active ? subscribeKeyboardState : subscribeNoKeyboardState, () =>
    active ? read() : idle,
  );
}
