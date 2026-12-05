import type { NativeSolusAPI, SolusAPI } from '@solus/contracts/host-api'
import type { Attachment } from '@solus/contracts/types'
import type { IpcContext } from '@solus/contracts/types'
import type { NativeOnlySolusMethod } from './native-api-overlay'

declare const hostApiBrand: unique symbol

export type HostApi = SolusAPI & {
  readonly [hostApiBrand]: true
  uploadFiles(files: File[], ctx: IpcContext): Promise<Attachment[] | null>
}

export interface LocalApi extends Pick<SolusAPI & NativeSolusAPI, NativeOnlySolusMethod> {}

export function asHostApi<Api extends object>(api: Api): HostApi {
  return api as HostApi
}
