


const PENDING_JUMP_MS = 30_000;
let pending: {
  readonly threadKey: string;
  readonly messageId: string;
} | null = null;
let expiry: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function clearExpiry() {
  if (expiry !== null) clearTimeout(expiry);
  expiry = null;
}

export function requestThreadMessageJump(threadKey: string, messageId: string): void {
  pending = { threadKey, messageId };
  clearExpiry();
  expiry = setTimeout(() => {
    expiry = null;
    pending = null;
    notify();
  }, PENDING_JUMP_MS);
  notify();
}

export function pendingThreadMessageJump(threadKey: string): string | null {
  return pending?.threadKey === threadKey ? pending.messageId : null;
}

export function finishThreadMessageJump(threadKey: string): void {
  if (pending?.threadKey !== threadKey) return;
  pending = null;
  clearExpiry();
  notify();
}

export function subscribeThreadMessageJump(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
