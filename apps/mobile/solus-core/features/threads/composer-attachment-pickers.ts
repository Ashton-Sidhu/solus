import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { isHeicFile } from '@solus/contracts/media-types'
import { imageMimeType } from '@t3tools/shared/image'
import { videoMimeType } from '@t3tools/shared/video'
import type { PickedFile } from '../conversation/lib/attachments'
import { renderPhoto } from '../../../src/lib/composerImageFit'

function pickedMediaMimeType(name: string, mimeType: string) {
  return videoMimeType({ name, mimeType }) ?? imageMimeType({ name, mimeType })
}

async function prepareJpeg(uri: string, name: string): Promise<PickedFile> {
  const photo = await renderPhoto(uri)
  return {
    uri: photo.uri,
    name: `${name.replace(/\.[^.]+$/, '')}.jpg`,
    mimeType: 'image/jpeg',
    size: new File(photo.uri).size,
  }
}

async function preparePickedFile(file: PickedFile): Promise<PickedFile> {
  if (!isHeicFile(file)) return file
  try {
    return await prepareJpeg(file.uri, file.name)
  } catch {
    // The host may be able to convert a photo that this device cannot decode.
    return file
  }
}

export async function pickComposerFiles(): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
  if (result.canceled) return []
  const files: PickedFile[] = []
  for (const asset of result.assets) {
    files.push(await preparePickedFile({
      uri: asset.uri,
      name: asset.name,
      mimeType: pickedMediaMimeType(asset.name, asset.mimeType ?? '') ?? asset.mimeType ?? null,
      size: asset.size ?? null,
    }))
  }
  return files
}
