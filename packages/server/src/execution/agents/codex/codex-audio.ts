import { AUDIO_SUFFIX, MAX_AUDIO_INPUT_BYTES, inspectAudio } from '../../../data/assets/audio'
import type { PromptFileAttachment } from '../prompt-file-refs'
import type { CodexAppServerClient } from './codex-agent'
import { listCodexModels } from './codex-models'
import type { UserInput } from './generated/v2/UserInput'

export async function codexAudioInput(
  run: { client: CodexAppServerClient; model: string; executedModel?: string },
  files: readonly PromptFileAttachment[],
): Promise<UserInput[]> {
  const recordings = files.filter((file) => AUDIO_SUFFIX.test(file.path))
  if (!recordings.length) return []
  const models = await listCodexModels(run.client, true, 3000).catch(() => [])
  const model = run.executedModel ?? run.model
  const active = models.find((entry) => entry.id === model) ?? models.find((entry) => entry.model === model)
  if (!active?.inputModalities?.includes('audio')) return []

  const input: UserInput[] = []
  let total = 0
  for (const { path } of recordings) {
    const audio = await inspectAudio(path, MAX_AUDIO_INPUT_BYTES - total).catch(() => null)
    if (!audio) continue
    total += audio.bytes
    if (total > MAX_AUDIO_INPUT_BYTES) return []
    input.push(audio.url ? { type: 'audio', url: audio.url } : { type: 'localAudio', path })
  }
  return input
}
