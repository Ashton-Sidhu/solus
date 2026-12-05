export class HostRpcError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
    this.name = 'HostRpcError'
  }
}

export function rpcErrorCode(error: Error): string | undefined {
  return error instanceof HostRpcError ? error.code : undefined
}

export class TransportDisconnectedError extends Error {
  code = 'TRANSPORT_DISCONNECTED'

  constructor(message = 'disconnected') {
    super(message)
    this.name = 'TransportDisconnectedError'
  }
}

export class HostGoneError extends TransportDisconnectedError {
  constructor(readonly serverId: string) {
    super(`The host ${serverId} was removed`)
    this.name = 'HostGoneError'
  }
}

export class HostUnreachableError extends TransportDisconnectedError {
  constructor(readonly serverId: string) {
    super(`The host ${serverId} is unreachable`)
    this.name = 'HostUnreachableError'
  }
}
