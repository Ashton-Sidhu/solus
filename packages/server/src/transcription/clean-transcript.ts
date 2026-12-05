const FILLER_WORD =
  /(?:[,;:]\s*)?(?<![\p{L}\p{N}_'-])(?:u+h+|u+m+|e+r+m+)(?![\p{L}\p{N}_'-])(?:\s*(?:[,;:]|\.{2,}))?/giu

export function cleanVoiceTranscript(transcript: string): string {
  return transcript
    .replace(FILLER_WORD, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .trim()
}
