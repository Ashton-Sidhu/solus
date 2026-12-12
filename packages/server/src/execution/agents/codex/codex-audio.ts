import { MAX_WAV_INPUT_BYTES, wavBytes } from '../../../data/assets/wav'
import type { PromptFileAttachment } from '../prompt-file-refs'
import type { CodexAppServerClient } from './codex-agent'
import { listCodexModels } from './codex-models'
import type { UserInput } from './generated/v2/UserInput'

export async function codexAudioInput(
  run: { client: CodexAppServerClient; model: string; executedModel?: string },
  files: readonly PromptFileAttachment[],
): Promise<UserInput[]> {
  const recordings = files.filter((file) => /\.wav$/i.test(file.name))
  if (!recordings.length) return []
  const models = await listCodexModels(run.client, true, 3000).catch(() => [])
  if (!models.length) return []

  const input: UserInput[] = []
  let total = 0
  for (const { path } of recordings) {
    const size = await wavBytes(path).catch(() => 0)
    if (!size) continue
    total += size
    if (total > MAX_WAV_INPUT_BYTES) return []
    input.push({ type: 'localAudio', path })
  }
  const model = run.executedModel ?? run.model
  const active = models.find((entry) => entry.id === model) ?? models.find((entry) => entry.model === model)
  return active?.inputModalities?.includes('audio') ? input : []
}
