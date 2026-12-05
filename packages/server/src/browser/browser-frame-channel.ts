import type { BrowserFrameHeader } from '@solus/contracts/browser-types'
import { createLogger } from '../logger'

const log = createLogger('browser', 'browser-frame-channel.ts')

export type BrowserFrameDelivery = (header: BrowserFrameHeader, data: Uint8Array) => void

export class BrowserFrameChannel {
  private readonly deliveries = new Map<string, BrowserFrameDelivery>()

  register(clientId: string, deliver: BrowserFrameDelivery): () => void {
    this.deliveries.set(clientId, deliver)
    return () => {
      if (this.deliveries.get(clientId) === deliver) this.deliveries.delete(clientId)
    }
  }

  publish(clientIds: Iterable<string>, header: BrowserFrameHeader, data: Uint8Array): void {
    for (const clientId of clientIds) {
      const deliver = this.deliveries.get(clientId)
      if (!deliver) continue
      try {
        deliver(header, data)
      } catch (error) {
        log.warn('browser_frame_delivery_failed', {
          browserPageId: header.browserPageId,
          clientId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
}
