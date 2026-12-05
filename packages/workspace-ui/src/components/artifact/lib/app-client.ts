import type { AppClientAnswers } from '@solus/client-core/app-calls'
import { blobFromParts } from '@solus/client-core/app-files'
import { downloadBlob } from '../../work/lib/work-export'

export const browserAppClient: AppClientAnswers = {
  async save(file) {
    let blob: Blob
    try {
      blob = blobFromParts([file.data], file.type)
    } catch {
      throw new Error('The file is not valid base64.')
    }
    downloadBlob(file.name, blob)
  },
}
