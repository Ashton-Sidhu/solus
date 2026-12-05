import { getContext, setContext } from 'svelte'
import type { Message } from '@solus/contracts/types'
import type { ReplyHtmlLayout } from '@solus/contracts/session-history'

type ReplyFrameMessage = Pick<Message, 'content' | 'replyHtmlLayout'>

const REPLY_FRAME_MESSAGE = Symbol('reply-frame-message')

export function setReplyFrameMessage(message: () => ReplyFrameMessage | undefined): void {
  setContext(REPLY_FRAME_MESSAGE, message)
}

export function getReplyFrameMessage(): (() => ReplyFrameMessage | undefined) | undefined {
  return getContext<(() => ReplyFrameMessage | undefined) | undefined>(REPLY_FRAME_MESSAGE)
}

export function replyFrameLayoutOf(message: ReplyFrameMessage | undefined, html: string): ReplyHtmlLayout | undefined {
  for (const frame of message?.replyHtmlLayout ?? []) {
    if (frame.bodyEnd - frame.bodyStart === html.length && message!.content.slice(frame.bodyStart, frame.bodyEnd) === html) return frame
  }
  return undefined
}
