const { contextBridge, ipcRenderer } = require('electron')

if (window.top === window && location.protocol === 'https:' && window.isSecureContext) {
  let pending = false
  const bridge = {
    async request(options) {
      if (pending || !document.hasFocus() || document.hidden || !navigator.userActivation.isActive
        || !document.featurePolicy?.allowsFeature('publickey-credentials-get')) return 'browser'
      pending = true
      try {
        return await ipcRenderer.invoke('solus:phone-passkey', options)
      } finally {
        pending = false
      }
    },
    cancel() {
      if (pending) ipcRenderer.send('solus:cancel-phone-passkey')
    },
  }
  contextBridge.executeInMainWorld({
    args: [bridge],
    func: phone => {
      const encode = value => {
        const bytes = ArrayBuffer.isView(value)
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : new Uint8Array(value)
        return bytes.toBase64({ alphabet: 'base64url', omitPadding: true })
      }
      const supportsPhoneRequest = extensions => {
        const names = Object.keys(extensions ?? {})
        if (!names.length) return true
        const { largeBlob, prf } = extensions
        return largeBlob?.read === true && largeBlob.write === undefined
          && Object.keys(largeBlob).every(name => name === 'read')
          && names.every(name => name === 'largeBlob' || name === 'prf')
          && (prf === undefined || (prf?.eval?.first != null && Object.keys(prf).every(name => name === 'eval')))
      }
      const useBrowser = (options, key) => !key || !['optional', 'required', undefined].includes(options.mediation)
        || options.password || options.identity || options.federated || options.digital
        || !supportsPhoneRequest(key.extensions)
        || (key.allowCredentials && !Array.isArray(key.allowCredentials))
        || key.allowCredentials?.some(item => item.type !== 'public-key')

      const install = page => {
        const target = page.defaultView
        if (!target?.PublicKeyCredential || !page.featurePolicy?.allowsFeature('publickey-credentials-get')) return
        const { credentials } = target.navigator
        if (!credentials) return
        const { PublicKeyCredential, AuthenticatorAssertionResponse, Uint8Array, DOMException } = target
        const original = credentials.get.bind(credentials)
        const decode = value => Uint8Array.fromBase64(value, { alphabet: 'base64url' }).buffer

        credentials.get = async function (options) {
          const key = options?.publicKey
          if (useBrowser(options, key) || !page.hasFocus() || !page.featurePolicy?.allowsFeature('publickey-credentials-get')) {
            return original(options)
          }

          const { signal } = options
          signal?.throwIfAborted()
          const cancel = () => phone.cancel()
          target.addEventListener('pagehide', cancel, { once: true })
          signal?.addEventListener('abort', cancel, { once: true })
          try {
            const result = await phone.request({
              rpId: key.rpId ?? location.hostname,
              challenge: encode(key.challenge),
              timeout: key.timeout,
              userVerification: key.userVerification ?? 'preferred',
              allowCredentials: (key.allowCredentials ?? []).map(item => ({ type: item.type, id: encode(item.id) })),
            })
            signal?.throwIfAborted()
            if (page.defaultView !== target) throw new DOMException('The page changed.', 'AbortError')
            if (result === 'browser') return original(options)
            if (!result) throw new DOMException('Phone sign-in was cancelled or unavailable.', 'NotAllowedError')
            const { rawId, response } = result
            const fields = { id: rawId, type: 'public-key', authenticatorAttachment: 'cross-platform' }
            const assertion = Object.create(AuthenticatorAssertionResponse.prototype, {
              clientDataJSON: { value: decode(response.clientDataJSON) },
              authenticatorData: { value: decode(response.authenticatorData) },
              signature: { value: decode(response.signature) },
              userHandle: { value: response.userHandle ? decode(response.userHandle) : null },
            })
            return Object.create(PublicKeyCredential.prototype, {
              id: { value: rawId },
              type: { value: fields.type },
              rawId: { value: decode(rawId) },
              authenticatorAttachment: { value: fields.authenticatorAttachment },
              response: { value: assertion },
              getClientExtensionResults: { value: () => ({}) },
              toJSON: { value: () => ({ ...fields, rawId, response, clientExtensionResults: {} }) },
            })
          } finally {
            if (page.defaultView === target) target.removeEventListener('pagehide', cancel)
            signal?.removeEventListener('abort', cancel)
          }
        }
      }

      install(document)
      document.addEventListener('load', event => {
        if (!event.isTrusted || !(event.target instanceof HTMLIFrameElement)) return
        const page = event.target.contentDocument
        if (page?.location.origin === location.origin) install(page)
      }, true)
    },
  })
}
