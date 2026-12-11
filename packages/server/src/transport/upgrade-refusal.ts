import type { Duplex } from 'node:stream'

export function refuseUpgrade(socket: Duplex, answer: string): void {
  socket.on('error', () => socket.destroy())
  socket.once('finish', () => socket.destroy())
  socket.end(answer)
}
