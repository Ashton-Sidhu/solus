if (!Reflect.has(AbortSignal, 'timeout')) {
  Reflect.set(AbortSignal, 'timeout', (ms: number): AbortSignal => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new Error('The operation timed out.')), ms)
    return controller.signal
  })
}
