import { getContext, setContext } from 'svelte'
import type { Message } from '@solus/contracts/types'
import type { ReplyHtmlLayout, ReplyImageSize } from '@solus/contracts/session-history'
import { markdownImagePath } from './markdown-image'

type ReplyFrameMessage = Pick<Message, 'content' | 'replyHtmlLayout' | 'replyImageSizes'>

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

export function replyImageSizeOf(message: ReplyFrameMessage | undefined, path: string, cwd: string | undefined): ReplyImageSize | undefined {
  return message?.replyImageSizes?.find((image) => markdownImagePath(image.src, cwd) === path)
}
