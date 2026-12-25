export function isAuthFailureMessage(message: string): boolean {
  return /\b401 unauthori[sz]ed\b|api error:?\s*401\b|authentication_(?:error|failed)|failed to authenticate|invalid (?:api key|x-api-key)|run \/login\b|\b(?:claude|codex) (?:auth )?login\b|not logged in|login expired|oauth token (?:has expired|revoked)|failed to refresh oauth token|oauth session expired|missing bearer/i.test(message)
}

// Claude Code tags a refused login on its assistant message (SDKAssistantMessageError); the wording varies by release, the code does not.
export function isClaudeLoginError(code: string | undefined): boolean {
  return code === 'authentication_failed' || code === 'oauth_org_not_allowed'
}
