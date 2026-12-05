import { Appearance, AppState, Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import * as Crypto from 'expo-crypto'
import * as Network from 'expo-network'
import Storage from 'expo-sqlite/kv-store'
import { File } from 'expo-file-system'
import { EncodingType, readAsStringAsync } from 'expo-file-system/legacy'
import { WsTransport } from '@solus/client-core/ws-transport'
import type { DocumentSyncEnvironment, DocumentSyncSignal } from '@solus/client-core/document-sync'
import { uuid } from '@solus/contracts/uuid'
import type { PlatformAdapters } from '../app/solus-app'
import { nativeApplicationVersion } from 'expo-application'
import type { HostConnections } from '../features/hosts/host-connections'
import { authSessionAuthorizer } from '../features/account/auth-session-authorizer'
import type { KeyValueStore, SecretStore } from './ports'
import { scanLocalNetwork } from './lan-scan'
import { nativeGet } from './native-get'
import { sqliteOfflineCacheDatabase } from './offline-cache-sqlite'
import { readNativeAddress } from './read-native-address'
import { uploadNativeAttachment } from '../../src/lib/nativeAttachmentTransfer'

const storage: KeyValueStore = {
  getItem: (key) => Storage.getItemSync(key),
  setItem: (key, value) => Storage.setItemSync(key, value),
  removeItem: (key) => { Storage.removeItemSync(key) },
  keys: () => Storage.getAllKeysSync(),
}

const keychainKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_')

const secrets: SecretStore = {
  get: (key) => SecureStore.getItemAsync(keychainKey(key)),
  set: (key, value) => SecureStore.setItemAsync(keychainKey(key), value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK }),
  delete: (key) => SecureStore.deleteItemAsync(keychainKey(key)),
}

function deviceLabel(): string {
  if (Platform.OS === 'ios') return Platform.isPad ? 'Solus for iPad' : 'Solus for iPhone'
  if (Platform.OS === 'android') return 'Solus for Android'
  return 'Solus mobile'
}

function settingsSyncEnvironment(): DocumentSyncEnvironment {
  let isOnline = true
  let isForeground = AppState.currentState === 'active'
  const listeners = new Set<(signal: DocumentSyncSignal) => void>()
  const tell = (signal: DocumentSyncSignal) => { for (const listener of Array.from(listeners)) listener(signal) }
  const onNetwork = (network: Network.NetworkState) => {
    const next = network.isConnected !== false && network.isInternetReachable !== false
    if (next === isOnline) return
    isOnline = next
    tell(next ? 'online' : 'offline')
  }
  void Network.getNetworkStateAsync().then(onNetwork, () => undefined)
  Network.addNetworkStateListener(onNetwork)
  AppState.addEventListener('change', (state) => {
    const next = state === 'active'
    if (next === isForeground) return
    isForeground = next
    tell(next ? 'foreground' : 'background')
  })
  return {
    isOnline: () => isOnline,
    isForeground: () => isForeground,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const expoPlatform: PlatformAdapters = {
  isIOS: Platform.OS === 'ios',
  preferSavedRouteOrder: Platform.OS === 'android',
  storage,
  secrets,
  fetch: (input, init) => fetch(input, init),
  readAddress: readNativeAddress,
  nativeGet,
  createTransport: (options) => new WsTransport(options),
  openBrowser: async (url) => {
    await WebBrowser.openBrowserAsync(url)
  },
  accountAuthorizer: authSessionAuthorizer({
    openAuthSession: (url, redirectUri) => WebBrowser.openAuthSessionAsync(url, redirectUri),
    dismissAuthSession: () => WebBrowser.dismissAuthSession(),
  }),
  accountCrypto: {
    randomBytes: (length) => Crypto.getRandomBytes(length),
    sha256: async (data) => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as Uint8Array<ArrayBuffer>)),
  },
  deviceLabel: deviceLabel(),
  uuid,
  applyAppearance: (mode) => Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode),
  settingsSyncEnvironment: settingsSyncEnvironment(),
  appVersion: nativeApplicationVersion ?? '0.0.0',
  scanLocalNetwork,
  offlineCache: sqliteOfflineCacheDatabase(),
  attachmentIo: {
    manageUpload: async (url, method) => (await fetch(url, { method })).status,
    readBase64: (uri) => readAsStringAsync(uri, { encoding: EncodingType.Base64 }),
    uploadFile: async (url, uri, transfer) => (await uploadNativeAttachment(new File(uri), url, {
      signal: transfer?.signal,
      onProgress: transfer?.reportProgress,
    })).status,
  },
}

export function watchAppLifecycle(connections: HostConnections, onForeground?: () => void): () => void {
  let state = AppState.currentState
  const appSubscription = AppState.addEventListener('change', (next) => {
    if (next === 'active' && state !== 'active') {
      connections.resume(Date.now())
      onForeground?.()
    }
    else if (next !== 'active' && state === 'active') connections.suspend(Date.now())
    state = next
  })
  const networkSubscription = Network.addNetworkStateListener((network) => {
    if (network.isConnected) connections.wake('activation')
  })
  return () => {
    appSubscription.remove()
    networkSubscription.remove()
  }
}
