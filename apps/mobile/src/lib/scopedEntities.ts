
export function scopedThreadKey(environmentId: string, threadId: string): string {
  return `${environmentId}:${threadId}`;
}



export function parseScopedThreadKey(key: string): { environmentId: string; threadId: string } | null {
  const separatorIndex = key.indexOf(":");
  if (separatorIndex <= 0 || separatorIndex >= key.length - 1) return null;
  return { environmentId: key.slice(0, separatorIndex), threadId: key.slice(separatorIndex + 1) };
}

export function threadKey(ref: { environmentId: string; threadId: string }): string {
  return `${ref.environmentId}\u0000${ref.threadId}`;
}
