import type { Locator, Page } from 'playwright-core'

async function pageReply<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The page stopped responding. Check the field before retrying.')), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function textField(target: Element | null): HTMLElement {
  let field = target ?? document.activeElement
  if (!target) {
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement
    if (!field || field.matches('iframe, frame, fencedframe, object, embed')) {
      throw new Error('Focus an editable text field before typing, or use its reference from browser_snapshot.')
    }
  }
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return field
  if (field instanceof HTMLElement && field.isContentEditable) return field
  const control = target?.closest('label')?.control
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) return control
  throw new Error('Choose a text field or an editable element.')
}

function watchField(field: HTMLElement, { timeoutMs, focus }: { timeoutMs: number; focus: boolean }) {
  const input = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field : null
  const type = input?.type
  if (type && !['text', 'textarea', 'email', 'number', 'password', 'search', 'tel', 'url'].includes(type)) {
    throw new Error('This input does not accept typed text.')
  }
  let host = field
  if (!input) {
    while (host.parentElement?.isContentEditable) host = host.parentElement
  }

  const events = new AbortController()
  const signal = AbortSignal.any([events.signal, AbortSignal.timeout(timeoutMs)])
  const lost = Promise.withResolvers<void>()
  let blurred = false
  let blocked = false
  // This function runs in the page. Methods avoid esbuild's injected name helpers.
  const guard = {
    editable() {
      return input
        ? !input.matches(':disabled') && !input.readOnly && input.type === type
        : host.isContentEditable
    },
    ready() {
      // A background Electron guest can own the keyboard target while document.hasFocus() is false.
      const root = host.getRootNode()
      return !blurred && !blocked && !signal.aborted && guard.editable() && host.isConnected
        && (root instanceof Document || root instanceof ShadowRoot) && root.activeElement === host
    },
    preventRedirect(event: Event) {
      if (!event.isTrusted || guard.ready()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      blocked = true
      lost.resolve()
    },
  }
  if (!guard.editable()) throw new Error('Choose an enabled, editable text field.')

  if (focus) host.focus()
  if (!guard.ready()) {
    blurred = true
  } else {
    const options = { capture: true, signal }
    host.addEventListener('blur', () => {
      blurred = true
      lost.resolve()
    }, { once: true, signal })
    for (const name of ['keydown', 'keypress', 'beforeinput']) {
      window.addEventListener(name, guard.preventRedirect, options)
    }
    if (host !== field) {
      const selection = window.getSelection()
      if (selection && (!field.contains(selection.anchorNode) || !field.contains(selection.focusNode))) {
        selection.collapse(field, field.childNodes.length)
      }
    }
  }
  signal.addEventListener('abort', () => lost.resolve(), { once: true })
  return {
    ready: guard.ready,
    lost: lost.promise,
    stop() {
      events.abort()
      return blocked
    },
  }
}

export async function typeInto(
  page: Page,
  target: Locator | undefined,
  text: string,
  clear: boolean,
  timeoutMs: number,
): Promise<void> {
  let sent = 0
  const deadline = Date.now() + timeoutMs
  const progress = () => `Sent ${sent} of ${text.length} UTF-16 code units. Check the field before retrying.`
  const remaining = () => {
    const ms = deadline - Date.now()
    if (ms <= 0) throw new Error(`Typing timed out. ${progress()}`)
    return ms
  }
  const lostFocus = () => new Error(`The field lost focus or stopped accepting text. ${progress()}`)
  const timeout = remaining()
  const locate = target
    ? target.evaluateHandle(textField, undefined, { timeout })
    : page.evaluateHandle(textField, null)
  await using field = await pageReply(locate, timeout)
  if (target && clear) {
    const valueOnly = await pageReply(field.evaluate(el => el instanceof HTMLInputElement
      && ['color', 'date', 'datetime-local', 'month', 'range', 'time', 'week'].includes(el.type)), remaining())
    if (valueOnly) {
      await field.fill(text, { timeout: remaining() })
      return
    }
  }

  const guardTimeout = remaining()
  await using guard = await pageReply(field.evaluateHandle(watchField, { timeoutMs: guardTimeout, focus: !!target }), guardTimeout)
  let interrupted = false
  const interrupt = () => { interrupted = true }
  void guard.evaluate(state => state.lost).then(interrupt, interrupt)
  const requireFocus = async () => {
    const timeout = remaining()
    if (interrupted || !await pageReply(guard.evaluate(state => state.ready()), timeout)) throw lostFocus()
  }
  try {
    await requireFocus()
    if (clear) {
      await field.selectText({ timeout: remaining() })
      await requireFocus()
      const deleteTimeout = remaining()
      await pageReply(page.keyboard.press('Delete'), deleteTimeout)
      await requireFocus()
    }
    for (const [key] of text.matchAll(/[\r\n]+|./gsu)) {
      if (sent && page.frames().length > 1) await requireFocus()
      if (interrupted) throw lostFocus()
      const timeout = remaining()
      const newline = key.startsWith('\r') || key.startsWith('\n')
      await pageReply(newline ? page.keyboard.insertText(key) : page.keyboard.type(key), timeout)
      sent += key.length
    }
  } catch (error) {
    await pageReply(guard.evaluate(state => state.stop()), 100).catch(() => {})
    throw error
  }
  if (await pageReply(guard.evaluate(state => state.stop()), remaining())) throw lostFocus()
}

function optionChoices(target: Element, values: string[]) {
  if (!(target instanceof HTMLSelectElement)) {
    throw new Error('Choose a native <select>. For a custom dropdown, click it open, then click its option.')
  }
  if (!target.multiple && values.length !== 1) throw new Error('This <select> takes exactly one option.')
  if (target.matches(':disabled')) return null
  const options = Array.from(target.options)
  const choices = []
  for (const entry of values) {
    const byValue = options.find(item => item.value === entry)
    if (byValue) {
      choices.push({ value: entry })
      continue
    }
    const option = options.find(item => item.label === entry)
      ?? options.find(item => item.label.trim() === entry.trim())
    if (!option) return null
    const duplicate = options.some(item => item.index < option.index && item.value === option.value)
    choices.push({ value: option.value, label: option.label, index: duplicate ? option.index : undefined })
  }
  return choices
}

export async function selectValues(target: Locator, values: string[], timeoutMs: number): Promise<string[]> {
  const deadline = Date.now() + timeoutMs
  const remaining = () => Math.max(1, deadline - Date.now())
  let choices = await target.evaluate(optionChoices, values, { timeout: remaining() })
  if (!choices) {
    try {
      await target.waitForFunction(optionChoices, values, { timeout: remaining() })
    } catch (error) {
      if (!(error instanceof Error && error.name === 'TimeoutError')) throw error
      throw new Error('The select stayed disabled or an option did not appear. Check the values or labels in a fresh snapshot.', { cause: error })
    }
    choices = await target.evaluate(optionChoices, values, { timeout: remaining() })
    if (!choices) throw new Error('The options changed. Take a fresh snapshot and try again.')
  }
  return target.selectOption(choices, { timeout: remaining() })
}
