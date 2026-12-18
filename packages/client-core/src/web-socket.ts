
export interface ClientWebSocket {
  readonly readyState: number
  send(data: string | Uint8Array): void
  close(code?: number, reason?: string): void
  addEventListener(type: 'open', listener: () => void): void
  addEventListener(type: 'message', listener: (event: { data: ArrayBuffer | string }) => void): void
  addEventListener(type: 'close', listener: (event: { code: number; reason: string }) => void): void
  addEventListener(type: 'error', listener: () => void): void
}

export type WebSocketFactory = (url: string) => ClientWebSocket

function browserWebSocket(url: string): ClientWebSocket {
  const socket = new WebSocket(url)
  socket.binaryType = 'arraybuffer'
  return socket
}

export let openWebSocket: WebSocketFactory = browserWebSocket

export function setWebSocketFactory(next: WebSocketFactory | null): void {
  openWebSocket = next ?? browserWebSocket
}
