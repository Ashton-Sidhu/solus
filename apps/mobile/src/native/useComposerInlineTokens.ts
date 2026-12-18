import { useMemo, useState } from "react";
import {
  collectComposerInlineTokens,
  type ComposerInlineToken,
} from "@solus-mobile/lib/shared/composerInlineTokens";

export function useComposerInlineTokens(text: string) {
  const [confirmed, setConfirmed] = useState<readonly ComposerInlineToken[]>([]);
  const tokens = useMemo(
    () => collectComposerInlineTokens(text, { preserveTrailingFrom: confirmed }),
    [text, confirmed],
  );
  if (
    tokens.length !== confirmed.length ||
    tokens.some((token, index) => {
      const previous = confirmed[index];
      return token.start !== previous?.start || token.source !== previous.source;
    })
  ) {
    setConfirmed(tokens);
    return tokens;
  }
  return confirmed;
}
