if (!Reflect.has(AbortSignal, 'timeout')) {
  Reflect.set(AbortSignal, 'timeout', (ms: number): AbortSignal => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new Error('The operation timed out.')), ms)
    return controller.signal
  })
}

if (!Reflect.has(AbortSignal, 'any')) {
  Reflect.set(AbortSignal, 'any', (signals: AbortSignal[]): AbortSignal => {
    const controller = new AbortController()
    const follow = (signal: AbortSignal) => controller.abort(signal.reason)
    for (const signal of signals) {
      if (signal.aborted) follow(signal)
      else signal.addEventListener('abort', () => follow(signal), { once: true })
    }
    return controller.signal
  })
}
