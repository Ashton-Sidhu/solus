import { formatCheckCode } from '@solus/contracts/add-machine'

export function newCheckCode(random: (values: Uint32Array) => Uint32Array = (values) => crypto.getRandomValues(values)): string {
  return formatCheckCode((n) => random(new Uint32Array(1))[0] % n)
}
