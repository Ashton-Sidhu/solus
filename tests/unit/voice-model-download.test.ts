import { afterAll, beforeEach, expect, mock, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import * as os from 'node:os'
import { join } from 'node:path'
import type { VoiceModelStatus } from '@solus/contracts/types'

const modelBytes = Buffer.from('fixture voice model: metadata and weights')
const model = {
  name: 'fixture-voice-model',
  version: 'fixture-v1',
  file: 'model.gguf',
  sha256: createHash('sha256').update(modelBytes).digest('hex'),
}
const prefixSize = 12
const prefixRange = 'bytes=' + prefixSize + '-'
const suffixContentRange = 'bytes ' + prefixSize + '-' + (modelBytes.length - 1) + '/' + modelBytes.length
const home = process.env.SOLUS_TEST_VOICE_DOWNLOAD_HOME ?? mkdtempSync(join(os.tmpdir(), 'solus-model-download-'))
const modelsDir = join(home, '.solus', 'models')
const rangeRequests: (string | undefined)[] = []
let respond: (response: ServerResponse, range: string | undefined) => void
const server = createServer((request, response) => {
  response.setHeader('Connection', 'close')
  rangeRequests.push(request.headers.range)
  respond(response, request.headers.range)
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
if (!address || typeof address === 'string') throw new Error('Expected a loopback HTTP endpoint')
const baseUrl = process.env.SOLUS_TEST_VOICE_DOWNLOAD_URL ?? 'http://127.0.0.1:' + address.port
process.env.SOLUS_PARAKEET_MODEL_BASE_URL = baseUrl
mock.module('../../resources/transcription/model.json', () => ({ default: model }))
mock.module('os', () => ({ ...os, homedir: () => home }))
mock.module('@solus/server/analytics', () => ({ captureServerEvent() {} }))

const downloader = await import('@solus/server/model-downloader')
const modelDirectory = join(modelsDir, model.name)
const marker = join(modelDirectory, '.installed')
expect(downloader.PARAKEET_MODEL_DIR).toBe(modelDirectory)

afterAll(() => {
  server.closeAllConnections()
  server.close()
  if (!process.env.SOLUS_TEST_VOICE_DOWNLOAD_HOME) rmSync(home, { recursive: true, force: true })
})

beforeEach(() => {
  if (!process.env.SOLUS_TEST_VOICE_DOWNLOAD_HOME) rmSync(modelsDir, { recursive: true, force: true })
  rangeRequests.length = 0
})

function sendFull(response: ServerResponse): void {
  response.writeHead(200, { 'Content-Length': modelBytes.length })
  response.end(modelBytes)
}

function sendSuffix(response: ServerResponse): void {
  const suffix = modelBytes.subarray(prefixSize)
  response.writeHead(206, {
    'Content-Length': suffix.length,
    'Content-Range': suffixContentRange,
  })
  response.end(suffix)
}

function sendPrefix(response: ServerResponse): void {
  response.writeHead(200, { 'Content-Length': modelBytes.length })
  response.write(modelBytes.subarray(0, prefixSize))
}

async function waitForProgress(size = prefixSize): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (existsSync(modelsDir)) {
      const partials = readdirSync(modelsDir).filter((name) => name.endsWith('.part'))
      if (partials.some((name) => statSync(join(modelsDir, name), { throwIfNoEntry: false })?.size === size)) return
    }
    await Bun.sleep(5)
  }
  throw new Error('Download did not write the fixture prefix')
}

async function interruptDownload(): Promise<void> {
  respond = (response) => {
    sendPrefix(response)
    const socket = response.socket!
    void waitForProgress().then(() => socket.destroy(), (error) => socket.destroy(error))
  }
  await expect(downloader.retryParakeetModel()).rejects.toThrow()
  expect(downloader.getVoiceModelStatus().state).toBe('error')
  expect(existsSync(marker)).toBe(false)
}

test('resumes a failed transfer and installs the full verified model', async () => {
  await interruptDownload()
  respond = (response, range) => {
    if (range) sendSuffix(response)
    else sendFull(response)
  }
  const statuses: VoiceModelStatus[] = []
  downloader.setVoiceModelStatusListener((status) => statuses.push(status))
  try {
    await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  } finally {
    downloader.setVoiceModelStatusListener(null)
  }
  expect(statuses).toContainEqual({ state: 'downloading', receivedBytes: prefixSize, totalBytes: modelBytes.length })
  expect(rangeRequests).toEqual([undefined, prefixRange])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
  expect(readFileSync(marker, 'utf8')).toBe(model.version)
  expect(downloader.getVoiceModelStatus()).toEqual({ state: 'ready' })
})

test('a cancelled transfer is shared by concurrent retry calls and can resume', async () => {
  respond = sendPrefix
  const download = downloader.retryParakeetModel()
  const rejected = download.catch((error) => error)
  expect(downloader.retryParakeetModel()).toBe(download)
  await waitForProgress()
  downloader.cancelParakeetModelDownload()
  expect(await rejected).toBeInstanceOf(Error)
  expect(await downloader.isParakeetModelReady()).toBe(false)

  respond = sendSuffix
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, prefixRange])
})

test('resumes a partial written by a host process that exits mid-download', async () => {
  respond = sendPrefix
  const child = Bun.spawn({
    cmd: [process.execPath, 'test', import.meta.path, '-t', '^download in the fixture host$'],
    env: {
      ...process.env,
      SOLUS_TEST_VOICE_DOWNLOAD_HOME: home,
      SOLUS_TEST_VOICE_DOWNLOAD_URL: baseUrl,
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  try {
    await waitForProgress()
    expect(existsSync(marker)).toBe(false)
  } finally {
    child.kill('SIGKILL')
    await child.exited
  }

  respond = sendSuffix
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, prefixRange])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
})

if (process.env.SOLUS_TEST_VOICE_DOWNLOAD_HOME) {
  test('download in the fixture host', async () => {
    await downloader.ensureParakeetModel()
  })
}

test('a failed full fallback keeps a larger saved prefix when the server ignores Range', async () => {
  await interruptDownload()
  const fallbackSize = prefixSize - 3
  respond = (response) => {
    response.writeHead(200, { 'Content-Length': modelBytes.length })
    response.write(modelBytes.subarray(0, fallbackSize))
    const socket = response.socket!
    void waitForProgress(fallbackSize).then(() => socket.destroy(), (error) => socket.destroy(error))
  }
  await expect(downloader.retryParakeetModel()).rejects.toThrow()
  expect(existsSync(marker)).toBe(false)
  respond = sendFull

  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, prefixRange, prefixRange])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
  expect(readdirSync(modelsDir)).toEqual([model.name])
})

test.each([
  [206, 'bytes 0-1/' + modelBytes.length],
  [206, 'bytes ' + prefixSize + '-' + (modelBytes.length - 1) + '/*'],
  [416, 'bytes */' + (prefixSize - 1)],
])('uses a fresh full request after HTTP %i with Content-Range %s', async (status, contentRange) => {
  await interruptDownload()
  respond = (response, range) => {
    if (range) {
      response.writeHead(status, { 'Content-Range': contentRange })
      response.end('discard this body')
    } else {
      sendFull(response)
    }
  }
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, prefixRange, undefined])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
})

test('keeps the same range after the server returns an HTTP error', async () => {
  await interruptDownload()
  respond = (response) => {
    response.writeHead(503)
    response.end()
  }
  await expect(downloader.retryParakeetModel()).rejects.toThrow('503')
  respond = sendSuffix
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, prefixRange, prefixRange])
})

test('verifies an already complete partial when the server returns HTTP 416', async () => {
  respond = (response) => {
    response.writeHead(200)
    response.write(modelBytes)
  }
  const download = downloader.retryParakeetModel()
  const rejected = download.catch((error) => error)
  await waitForProgress(modelBytes.length)
  downloader.cancelParakeetModelDownload()
  expect(await rejected).toBeInstanceOf(Error)

  respond = (response) => {
    response.writeHead(416, { 'Content-Range': 'bytes */' + modelBytes.length })
    response.end()
  }
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, 'bytes=' + modelBytes.length + '-'])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
})

test('discards a checksum failure and preserves the prior installed files', async () => {
  const oldModel = 'old model'
  const oldVersion = 'old version'
  await interruptDownload()
  mkdirSync(modelDirectory)
  writeFileSync(marker, oldVersion)
  writeFileSync(downloader.PARAKEET_MODEL_FILE, oldModel)
  respond = (response) => {
    response.writeHead(206, {
      'Content-Range': suffixContentRange,
    })
    response.end(Buffer.alloc(modelBytes.length - prefixSize))
  }

  await expect(downloader.retryParakeetModel()).rejects.toThrow('Checksum mismatch')
  expect(readFileSync(marker, 'utf8')).toBe(oldVersion)
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE, 'utf8')).toBe(oldModel)
  expect(readdirSync(modelsDir)).toEqual([model.name])

  respond = sendFull
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([undefined, prefixRange, undefined])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
  expect(readFileSync(marker, 'utf8')).toBe(model.version)
})

test('recovers a verified model after an interrupted install and reuses the cache', async () => {
  mkdirSync(modelDirectory, { recursive: true })
  writeFileSync(downloader.PARAKEET_MODEL_FILE, modelBytes)
  expect(await downloader.isParakeetModelReady()).toBe(false)
  respond = (response) => {
    response.writeHead(503)
    response.end()
  }

  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(await downloader.isParakeetModelReady()).toBe(true)
  expect(readFileSync(marker, 'utf8')).toBe(model.version)
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  expect(rangeRequests).toEqual([])
})

test('checks a range body against its declared size and keeps only valid progress', async () => {
  await interruptDownload()
  const suffix = modelBytes.subarray(prefixSize)
  const addedBytes = 4
  respond = (response) => {
    response.writeHead(206, { 'Content-Range': suffixContentRange, 'Transfer-Encoding': 'chunked' })
    response.write(suffix.subarray(0, addedBytes))
    response.end()
  }
  await expect(downloader.retryParakeetModel()).rejects.toThrow('ended before its declared length')

  const offset = prefixSize + addedBytes
  respond = (response) => {
    response.writeHead(206, {
      'Content-Range': 'bytes ' + offset + '-' + (modelBytes.length - 1) + '/' + modelBytes.length,
      'Transfer-Encoding': 'chunked',
    })
    response.write(Buffer.concat([modelBytes.subarray(offset), Buffer.of(0)]))
    response.end()
  }
  await expect(downloader.retryParakeetModel()).rejects.toThrow('exceeded its declared length')
  expect(await downloader.isParakeetModelReady()).toBe(false)

  respond = sendFull
  await expect(downloader.retryParakeetModel()).resolves.toBe(modelDirectory)
  const resumedRange = 'bytes=' + offset + '-'
  expect(rangeRequests).toEqual([undefined, prefixRange, resumedRange, resumedRange])
  expect(readFileSync(downloader.PARAKEET_MODEL_FILE)).toEqual(modelBytes)
})
