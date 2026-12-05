import { isNoReplyNotice } from '../../../contexts/workspace/session.utils'

export { isAgentNotice } from '../../../contexts/workspace/session.utils'

export const NO_REPLY_LABEL = 'No reply'

export function noticeText(content: string): string {
  if (isNoReplyNotice(content)) return NO_REPLY_LABEL
  return content.trim().replace(/^\[/, '').replace(/\]$/, '')
}
