import { z } from 'zod'

export type LoginCommand =
  | { frameId: string; worldName: string }
  | { executionContextId: number; functionDeclaration: string; arguments: { value: string | boolean }[]; returnByValue: true }

export const loginFrame = z.object({ frameTree: z.object({ frame: z.object({ id: z.string(), url: z.string() }) }) })
export const loginContext = z.object({ executionContextId: z.number() })
export const loginResponse = z.object({ result: z.object({ value: z.enum(['filled', 'username', 'none']) }) })

export const loginReply = z.union([loginFrame, loginContext, loginResponse])
export async function fillForm(
  send: (method: string, params?: LoginCommand) => Promise<z.infer<typeof loginReply>>,
  origin: string, account: string, password: string, signup: boolean,
): Promise<string> {
  try {
    const { frameTree: { frame } } = loginFrame.parse(await send('Page.getFrameTree'))
    if (new URL(frame.url).origin !== origin) throw new Error()
    const context = loginContext.parse(await send('Page.createIsolatedWorld', { frameId: frame.id, worldName: 'solus-login' }))
    const { result } = loginResponse.parse(await send('Runtime.callFunctionOn', {
      executionContextId: context.executionContextId,
      functionDeclaration: FILL_INPUTS,
      arguments: [origin, account, password, signup].map(value => ({ value })),
      returnByValue: true,
    }))
    if (result.value === 'filled') return 'Filled. Review the form before submitting.'
    if (result.value === 'username') return 'Username filled. Select the account again on the password step.'
    return 'No matching visible fields. Focus the login field and try again.'
  } catch {
    throw new Error('Could not fill this page. Check the address and try again.')
  }
}

const FILL_INPUTS = `function (origin, account, password, signup) {
  if (location.origin !== origin || !window.isSecureContext || window !== window.top) return 'none'
  const inputs = Array.from(document.querySelectorAll('input')).filter(input =>
    !input.disabled && !input.readOnly && input.getClientRects().length && input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    && (!input.form || new URL(input.form.action, location.href).origin === origin))
  const passwords = inputs.filter(input => input.type === 'password' && (signup ? input.autocomplete !== 'current-password' : input.autocomplete !== 'new-password'))
  const focused = inputs.find(input => input === document.activeElement)
  function selectedPassword() {
    return passwords.find(input => input === focused) ?? passwords.find(input => focused?.form && input.form === focused.form)
    ?? (passwords.length === 1 || signup ? passwords[0] : undefined)
  }
  const field = selectedPassword()
  if (!field && passwords.length) return 'none'
  const usernames = inputs.filter(input => (!field || input.form === field.form) &&
    ['text','email','tel'].includes(input.type) && !input.autocomplete.includes('one-time-code') &&
    (input.type === 'email' || /user|email|login|account/i.test([input.name, input.id, input.autocomplete, input.placeholder].join(' '))))
  const plain = inputs.filter(input => field && input.form === field.form && input.type === 'text'
    && !input.autocomplete && input.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING)
  const username = usernames.find(input => input === focused) ?? usernames[0] ?? (plain.length === 1 ? plain[0] : undefined)
  function fill(input, value) {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  if (username) fill(username, account)
  if (!field) return username ? 'username' : 'none'
  if (!field.isConnected || field.type !== 'password' || location.origin !== origin) return 'none'
  fill(field, password)
  if (signup && field.form) {
    for (const input of passwords) {
      if (input !== field && input.form === field.form && input.type === 'password' && input.autocomplete === 'new-password') fill(input, password)
    }
  }
  return 'filled'
}`
