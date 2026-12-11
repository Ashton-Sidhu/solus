import { useSyncExternalStore } from "react";
import { KeyboardController, KeyboardEvents } from "react-native-keyboard-controller";


let keyboardShowing = KeyboardController.isVisible();
const watchers = new Set<() => void>();
function setKeyboardShowing(next: boolean) {
  if (keyboardShowing === next) return;
  keyboardShowing = next;
  for (const watcher of [...watchers]) watcher();
}
KeyboardEvents.addListener("keyboardWillShow", () => setKeyboardShowing(true));
KeyboardEvents.addListener("keyboardWillHide", () => setKeyboardShowing(false));

function watchKeyboardShowing(onChange: () => void) {
  watchers.add(onChange);
  return () => {
    watchers.delete(onChange);
  };
}
function watchNothing() {
  return () => {};
}
const getKeyboardShowing = () => keyboardShowing;
const getNotShowing = () => false;

export function useSoftKeyboardShowing(watching: boolean) {
  return useSyncExternalStore(
    watching ? watchKeyboardShowing : watchNothing,
    watching ? getKeyboardShowing : getNotShowing,
  );
}
