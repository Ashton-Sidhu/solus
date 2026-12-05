import type { SessionHistoryPage, WireSessionLoadMessage } from '@solus/contracts/session-history'
import { TranscriptModel } from '../../apps/mobile/solus-core/features/conversation/lib/transcript-model'
import { conversationFeed } from '../../apps/mobile/src/solus/conversation-feed'

export function longHistory(turns: number, replyWords = 120): SessionHistoryPage {
  const messages: WireSessionLoadMessage[] = []
  for (let turn = 0; turn < turns; turn++) {
    const at = turn * 10
    messages.push({ role: 'user', content: `Question ${turn}: why does this module allocate on every keystroke?`, messageId: `u${turn}`, timestamp: at })
    messages.push({ role: 'tool', toolId: `t${turn}`, toolName: 'Read', toolInput: `{"file_path":"/repo/src/file-${turn}.ts"}`, content: '', timestamp: at + 1 })
    messages.push({ role: 'tool_result', toolResultForId: `t${turn}`, content: 'line\n'.repeat(20), status: 'ok', timestamp: at + 2 })
    messages.push({ role: 'assistant', content: 'word '.repeat(replyWords), messageId: `a${turn}`, timestamp: at + 3 })
  }
  return { messages, before: null }
}

export function conversation(turns: number): TranscriptModel {
  const model = TranscriptModel.fromHistory('workload', longHistory(turns))
  model.takeChanges()
  return model
}

export function feedRows(model: TranscriptModel) {
  return conversationFeed(
    { item: (id) => model.items.get(id), subscribeItem: () => () => {} },
    model.order,
    'workload',
    () => null,
  ).get()
}

export type StreamStep = {
  orderChanged: boolean
  changedItems: string[]
}

function take(model: TranscriptModel): StreamStep {
  const changes = model.takeChanges()
  return { orderChanged: changes.order, changedItems: changes.items }
}

export function streamChunk(model: TranscriptModel, chunk = 'word '): StreamStep {
  model.apply({ type: 'text_chunk', text: chunk, streaming: true })
  return take(model)
}

export function streamReply(model: TranscriptModel, chunks: number, chunk = 'word '): StreamStep[] {
  model.apply({ type: 'user_message', text: 'Stream the next answer.', clientPromptId: `prompt-${model.order.length}` })
  const steps = [take(model)]
  for (let index = 0; index < chunks; index++) steps.push(streamChunk(model, chunk))
  return steps
}
