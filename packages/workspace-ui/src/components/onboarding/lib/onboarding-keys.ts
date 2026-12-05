export function isTypingTarget(target: Pick<HTMLElement, 'tagName' | 'isContentEditable'>): boolean {
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
}
