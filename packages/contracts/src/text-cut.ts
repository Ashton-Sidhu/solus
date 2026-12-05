export function cutText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  const lastKept = text.charCodeAt(maxLength - 1)
  return text.slice(0, lastKept >= 0xd800 && lastKept <= 0xdbff ? maxLength - 1 : maxLength)
}

export function cutTextEnd(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  const firstKept = text.charCodeAt(text.length - maxLength)
  return text.slice(text.length - maxLength + (firstKept >= 0xdc00 && firstKept <= 0xdfff ? 1 : 0))
}
