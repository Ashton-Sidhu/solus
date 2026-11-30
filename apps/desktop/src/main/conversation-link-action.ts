import type { MenuItemConstructorOptions } from 'electron'
import { selectedWebUrl } from '@solus/workspace-ui/components/conversation/lib/external-link'

/** The address "Open in default browser" opens: the link under the pointer,
 *  else a selection that is one whole address. Never text in a field the
 *  person is typing in. */
export function defaultBrowserUrl(linkUrl: string | null, selectionText: string, isEditable: boolean): string | null {
  if (linkUrl) return linkUrl
  return isEditable ? null : selectedWebUrl(selectionText)
}

/** Add to the native text menu without taking over clipboard or quote actions.
 *  The link under the pointer wins; otherwise the selection must be one address. */
export function conversationLinkAction(
  linkUrl: string | null,
  selectionText: string,
  sourceTabId: string | null,
  isEditable: boolean,
  onOpen: (url: string, sourceTabId: string) => void,
): MenuItemConstructorOptions | null {
  if (!sourceTabId || isEditable) return null
  const url = linkUrl ?? selectedWebUrl(selectionText)
  if (!url) return null
  return {
    label: 'Open link',
    click: () => onOpen(url, sourceTabId),
  }
}
