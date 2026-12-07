import type { HostDiskSpace, HostLoad } from '@solus/contracts/host-resources'
import { formatResourceBytes } from './host-resource-watch'

function usage(space: HostDiskSpace): string {
  return `${formatResourceBytes(Math.max(0, space.totalBytes - space.availableBytes))} / ${formatResourceBytes(space.totalBytes)} used · ${formatResourceBytes(space.availableBytes)} free`
}

export function hostDiskDetails(load: HostLoad | undefined): Array<{ label: string; value: string }> {
  const disks = load?.mountedDisks?.disks ?? []
  const dataDisk = load?.dataDisk ?? (load?.mountedDisks ? undefined : load?.readings?.disk)
  const legacyFree = load?.mountedDisks ? null : load?.diskAvailableBytes
  if (!disks.length && !dataDisk && legacyFree == null && load?.severeSince.disk === undefined) return [{ label: 'Disk usage', value: 'Unavailable' }]
  const rows = []
  if (disks.length) {
    const total = disks.reduce((sum, disk) => ({
      totalBytes: sum.totalBytes + disk.totalBytes,
      availableBytes: sum.availableBytes + disk.availableBytes,
    }), { totalBytes: 0, availableBytes: 0 })
    const label = load?.mountedDisks?.complete ? 'Host storage' : 'Reported storage (partial)'
    rows.push({ label: `${label} · ${disks.length} ${disks.length === 1 ? 'disk' : 'disks'}`, value: usage(total) })
    rows.push(...disks.map((disk) => ({ label: disk.mount, value: usage(disk) })))
  } else {
    rows.push({ label: 'Mounted disks', value: 'Unavailable' })
  }
  if (dataDisk) rows.push({ label: 'Solus data disk', value: usage(dataDisk) })
  else if (legacyFree != null) rows.push({ label: 'Solus data disk', value: `${formatResourceBytes(legacyFree)} free` })
  if (load?.severeSince.disk !== undefined) rows.push({ label: 'Low disk space', value: 'The Solus data disk is low on free space.' })
  return rows
}
