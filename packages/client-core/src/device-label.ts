import { localApi } from './local-api'

export function defaultDeviceLabel(): string {
  if (localApi.getPlatform() !== 'web') return 'Solus desktop'
  const ua = navigator.userAgent
  const os = /iPhone|iPad/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Mac OS/.test(ua) ? 'macOS'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux'
    : 'device'
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /Chrome/.test(ua) ? 'Chrome'
    : /Firefox/.test(ua) ? 'Firefox'
    : /Safari/.test(ua) ? 'Safari'
    : 'Browser'
  return `${browser} on ${os}`
}
