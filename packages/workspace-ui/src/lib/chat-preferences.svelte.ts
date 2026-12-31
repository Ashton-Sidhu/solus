function preference(key: string, fallback = true) {
  function read() {
    try {
      const stored = globalThis.localStorage?.getItem(key) ?? null
      return stored === null ? fallback : stored !== 'false'
    } catch {
      return fallback
    }
  }

  let enabled = $state(read())
  globalThis.window?.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) enabled = read()
  })
  return {
    get enabled() { return enabled },
    set(value: boolean) {
      enabled = value
      try {
        localStorage.setItem(key, String(value))
      } catch {
        // Storage may be disabled for this window.
      }
    },
  }
}

export const chatPreferences = {
  fileDialog: preference('solus-chat-file-dialog'),
  selectCode: preference('solus-chat-select-code'),
  copyFile: preference('solus-chat-copy-file'),
  foldUpdates: preference('solus-chat-fold-updates', false),
}
