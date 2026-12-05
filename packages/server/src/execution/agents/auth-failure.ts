export function isAuthFailureMessage(message: string): boolean {
  return /\b401 unauthori[sz]ed\b|api error:?\s*401\b|authentication_(?:error|failed)|invalid api key|please run \/login|not logged in|oauth token (?:has expired|revoked)|failed to refresh oauth token|oauth session expired|missing bearer/i.test(message)
}
