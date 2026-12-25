function preference(key: string) {
  function read() {
    try {
      return globalThis.localStorage?.getItem(key) !== 'false'
    } catch {
      return true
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
}
