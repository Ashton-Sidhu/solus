import type { OwnerWindow } from './owner-window'

export function canCopyPng(ownerWindow: OwnerWindow = window): boolean {
  // A page on plain HTTP has no clipboard object.
  const clipboard: Partial<Clipboard> | undefined = ownerWindow.navigator.clipboard
  return Boolean(clipboard?.write && ownerWindow.ClipboardItem && (ownerWindow.ClipboardItem.supports?.('image/png') ?? true))
}

export async function copyPng(renderPng: () => Promise<Blob>, ownerWindow: OwnerWindow = window): Promise<void> {
  if (!canCopyPng(ownerWindow)) throw new Error('This browser cannot copy images.')
  // Safari allows the write only while the click is handled, so the picture goes in as a promise.
  const png = Promise.resolve().then(renderPng)
  void png.catch(() => {})
  try {
    await ownerWindow.navigator.clipboard.write([new ownerWindow.ClipboardItem({ 'image/png': png })])
  } catch (error) {
    // The clipboard hides why the picture failed, so a failed picture reports its own reason.
    await png
    throw error
  }
}
