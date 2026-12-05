export function desktopCaptureSupport(platform: string) {
  return {
    screenshot: platform === 'linux' || platform === 'darwin' || platform === 'win32',
  }
}
