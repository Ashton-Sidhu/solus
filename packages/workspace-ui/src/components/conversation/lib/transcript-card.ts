export function isNestedInteractive(
  target: EventTarget | null,
  root: EventTarget | null,
): boolean {
  if (!(target instanceof Element)) return false;
  const interactive = target.closest(
    "a, button, input, textarea, select, [role='button']",
  );
  return !!interactive && interactive !== root;
}
