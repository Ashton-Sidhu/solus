import { useCallback, useSyncExternalStore } from 'react'
import type { DevicePreferenceField, DevicePreferences } from '../features/preferences/device-preferences'

export function useDevicePreference<T>(preferences: DevicePreferences, field: DevicePreferenceField<T>): T | undefined {
  const subscribe = useCallback((listener: () => void) => preferences.subscribe(field.key, listener), [preferences, field.key])
  const read = useCallback(() => preferences.get(field), [preferences, field])
  return useSyncExternalStore(subscribe, read, read)
}
