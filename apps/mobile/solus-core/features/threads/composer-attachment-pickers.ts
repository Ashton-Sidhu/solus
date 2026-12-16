import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { isHeicFile } from '@solus/contracts/media-types'
import { imageMimeType } from '../../lib/shared/image'
import { videoMimeType } from '../../lib/shared/video'
import type { PickedFile } from '../conversation/lib/attachments'
import { MAX_IMAGE_SOURCE_BYTES } from '@solus/client-core/image-attachments'
import { fitComposerImageFile, renderPhotoFile } from '../../../src/lib/composerImageFit'

function pickedMediaMimeType(name: string, mimeType: string) {
  return videoMimeType({ name, mimeType }) ?? imageMimeType({ name, mimeType })
}

async function prepareJpeg(uri: string, name: string, forChat: boolean): Promise<PickedFile> {
  const photo = await renderPhotoFile(uri, 'jpeg', forChat ? undefined : true)
  return {
    uri: photo.uri,
    name: `${name.replace(/\.[^.]+$/, '')}.jpg`,
    mimeType: 'image/jpeg',
    size: photo.sizeBytes,
  }
}

async function preparePickedFile(file: PickedFile, forChat: boolean): Promise<PickedFile> {
  const heic = isHeicFile(file)
  if (!heic && (!forChat || !file.mimeType?.startsWith('image/'))) return file
  const size = file.size ?? new File(file.uri).size
  if (size != null && size > MAX_IMAGE_SOURCE_BYTES) return file
  if (!heic) {
    const fitted = await fitComposerImageFile({ uri: file.uri, mimeType: file.mimeType ?? '', sizeBytes: size ?? undefined })
    return fitted ? { ...file, uri: fitted.uri, size: fitted.sizeBytes, width: fitted.width, height: fitted.height } : file
  }
  try {
    return await prepareJpeg(file.uri, file.name, forChat)
  } catch {
    return file
  }
}

export async function pickComposerFiles(destination: 'chat' | 'browser'): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
  if (result.canceled) return []
  const files: PickedFile[] = []
  for (const asset of result.assets) {
    files.push(await preparePickedFile({
      uri: asset.uri,
      name: asset.name,
      mimeType: pickedMediaMimeType(asset.name, asset.mimeType ?? '') ?? asset.mimeType ?? null,
      size: asset.size ?? null,
    }, destination === 'chat'))
  }
  return files
}
