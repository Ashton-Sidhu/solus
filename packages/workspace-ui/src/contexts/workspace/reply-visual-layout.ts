import type { HostApi } from '@solus/client-core/host-api'
import type { Message } from '@solus/contracts/types'

const HTML_FENCE = /(?:`{3,}|~{3,})[ \t]*html\b/i
const loading = new WeakSet<Message>()

export async function attachReplyVisualLayout(api: HostApi, sessionId: string, message: Message): Promise<void> {
  if (message.role !== 'assistant' || message.toolName || message.replyHtmlLayout || loading.has(message)) return
  const reply = message.content
  if (!HTML_FENCE.test(reply)) return
  loading.add(message)
  const layout = await api.loadReplyVisualLayout({ sessionId, reply }).catch(() => null)
  loading.delete(message)
  if (layout && message.content === reply && !message.replyHtmlLayout) message.replyHtmlLayout = layout
}
