export function keysIn<T extends object>(value: T): Extract<keyof T, string>[] {
  const keys: Extract<keyof T, string>[] = []
  for (const key in value) keys.push(key)
  return keys
}
