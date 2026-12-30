import type { AppFileView } from '@solus/contracts/apps'
import { appFileRefusal, blobFileSource, blobFromParts, readAppFileParts, uploadAppFile, type AppHostCall } from '@solus/client-core/app-files'
import type { SaveOutcome } from '../../../../lib/signed-file-download'
import { downloadBlob } from '../../../work/lib/work-export'


export interface FileUpload {
  name: string
  size: number
  sentBytes: number
  error: string | null
}

export function uploadPercent(upload: Pick<FileUpload, 'size' | 'sentBytes'>): number {
  return upload.size === 0 ? 100 : Math.min(100, Math.round((upload.sentBytes / upload.size) * 100))
}

export function uploadRefusal(file: Pick<File, 'size'>): string | null {
  return appFileRefusal(file.size)
}

export function uploadFile(call: AppHostCall, file: File, onProgress: (sentBytes: number) => void): Promise<AppFileView> {
  return uploadAppFile(call, blobFileSource(file, file.name), onProgress)
}

export async function downloadFile(call: AppHostCall, file: Pick<AppFileView, 'id' | 'name' | 'type'>): Promise<SaveOutcome> {
  downloadBlob(file.name, blobFromParts(await readAppFileParts(call, file.id), file.type))
  return 'started'
}

export function uploadsHeading(uploads: readonly Pick<FileUpload, 'size' | 'sentBytes' | 'error'>[], isUploading: boolean): string {
  const failed = uploads.filter((upload) => upload.error !== null).length
  if (isUploading) {
    const sent = uploads.filter((upload) => upload.error === null && uploadPercent(upload) === 100).length
    return `Uploading ${Math.min(sent + 1, uploads.length - failed)} of ${uploads.length - failed}`
  }
  return failed === 1 ? '1 file was not uploaded' : `${failed} files were not uploaded`
}

