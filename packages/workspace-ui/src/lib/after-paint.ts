export function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (!('requestAnimationFrame' in globalThis)) return resolve()
    let frame: number | undefined
    const finish = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      clearTimeout(timeout)
      resolve()
    }
    const timeout = setTimeout(finish, 1_000)
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish) })
  })
}
