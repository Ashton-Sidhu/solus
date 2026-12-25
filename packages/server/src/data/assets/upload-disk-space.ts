import { statfs } from 'fs/promises'
import { diskSpaceOf } from '../../host/host-resources'

const FREE_SPACE_RESERVE_BYTES = 1024 * 1024 * 1024

export interface UploadSpaceClaim {
  wrote(bytes: number): void
  release(): void
}

async function readFreeBytes(directory: string): Promise<number | null> {
  const stats = await statfs(directory).catch(() => null)
  return (stats && diskSpaceOf(stats)?.availableBytes) ?? null
}

export class UploadDiskSpace {
  private claimedBytes = 0

  constructor(private readonly freeBytes: (directory: string) => Promise<number | null> = readFreeBytes) {}

  async hasRoom(directory: string, bytes: number): Promise<boolean> {
    const claimedAtSample = this.claimedBytes
    return this.fits(await this.freeBytes(directory), claimedAtSample, bytes)
  }

  async claim(directory: string, bytes: number): Promise<UploadSpaceClaim | null> {
    const claimedAtSample = this.claimedBytes
    if (!this.fits(await this.freeBytes(directory), claimedAtSample, bytes)) return null
    this.claimedBytes += bytes
    let unwritten = bytes
    const settle = (settled: number) => {
      unwritten -= settled
      this.claimedBytes -= settled
    }
    return {
      wrote: (written) => settle(Math.min(written, unwritten)),
      release: () => settle(unwritten),
    }
  }

  private fits(free: number | null, claimedAtSample: number, bytes: number): boolean {
    return free === null || free >= FREE_SPACE_RESERVE_BYTES + Math.max(claimedAtSample, this.claimedBytes) + bytes
  }
}

export const uploadDiskSpace = new UploadDiskSpace()
