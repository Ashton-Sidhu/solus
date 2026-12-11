import { mFallback, msg } from 'gt-react-native'
import { parseNewThreadLink as parseNewThreadLinkWith, PROMPT_LINK_MAX_PROMPT_LENGTH, parseThreadLinkPrompt as parseThreadLinkPromptWith } from './promptLinks'
import type { PromptLinkResult, NewThreadLink, PromptLinkError, LinkedPrompt } from './promptLinks'

type MFunctionType = typeof mFallback

function promptLinkErrorMessage(error: PromptLinkError, resolve: MFunctionType): string {
  switch (error) {
    case 'prompt-too-long':
      return resolve(
        msg('This prompt is longer than {maxLength} characters, so Solus did not open it.', {
          maxLength: PROMPT_LINK_MAX_PROMPT_LENGTH.toLocaleString('en-US'),
        }),
      )
    case 'prompt-only-hidden':
      return resolve(
        msg(
          'This prompt had only hidden characters, so it may be malicious. Solus did not open it.',
        ),
      )
    case 'unreadable-pull-request':
      return resolve(msg('This link names a pull request Solus cannot read.'))
    case 'missing-prompt':
      return resolve(msg('This link has no prompt.'))
    case 'unreadable-repository':
      return resolve(msg('This link names a repository Solus cannot read.'))
  }
}

export function parseNewThreadLink(
  search: string,
  resolve: MFunctionType = mFallback,
): PromptLinkResult<NewThreadLink> {
  return parseNewThreadLinkWith(search, (error) => promptLinkErrorMessage(error, resolve))
}

export function parseThreadLinkPrompt(
  search: string,
  resolve: MFunctionType = mFallback,
): PromptLinkResult<LinkedPrompt | null> {
  return parseThreadLinkPromptWith(search, (error) => promptLinkErrorMessage(error, resolve))
}
