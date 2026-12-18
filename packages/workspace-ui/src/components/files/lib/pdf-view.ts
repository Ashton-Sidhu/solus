/// <reference types="vite/client" />
import * as pdfjsLib from 'pdfjs-dist'
import { localApi } from '@solus/client-core/local-api'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import { bindPdfPinch, MAX_SCALE, MIN_SCALE } from './pdf-pinch'

const SCALE_STEP = 1.25

export interface PdfViewState {
  pageCount: number
  currentPage: number
  scalePercent: number
  matches: { current: number; total: number } | null
}

export interface PdfPasswordRequest {
  incorrect: boolean
  submit(password: string): void
}

export interface PdfView {
  zoomIn(): void
  zoomOut(): void
  fitWidth(): void
  find(query: string, options?: { again?: boolean; backwards?: boolean }): void
  destroy(): void
}

type ViewerModule = typeof import('pdfjs-dist/web/pdf_viewer.mjs')
let viewerModule: Promise<ViewerModule> | null = null

function loadViewerModule(): Promise<ViewerModule> {
  if (!viewerModule) {
    const pdfjsGlobal: typeof globalThis & { pdfjsLib?: typeof pdfjsLib } = globalThis
    pdfjsGlobal.pdfjsLib = pdfjsLib
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl
    viewerModule = import('pdfjs-dist/web/pdf_viewer.mjs')
  }
  return viewerModule
}

export async function openPdfView(
  url: string,
  container: HTMLDivElement,
  viewer: HTMLDivElement,
  onChange: (state: PdfViewState) => void,
  options: { onPassword?: (request: PdfPasswordRequest) => void } = {},
): Promise<PdfView> {
  const { EventBus, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } = await loadViewerModule()
  const eventBus = new EventBus()
  const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK })
  const addLinkAttributes = linkService.addLinkAttributes.bind(linkService)
  linkService.addLinkAttributes = (link, href, newWindow) => {
    const target = URL.parse(href)
    if (target?.protocol !== 'https:' && target?.protocol !== 'http:') return
    addLinkAttributes(link, href, newWindow)
    link.onclick = (event) => {
      event.preventDefault()
      void localApi.openExternal(href)
    }
  }
  const findController = new PDFFindController({ linkService, eventBus })
  const pdfViewer = new PDFViewer({
    container, viewer, eventBus, linkService, findController, removePageBorders: true,
    annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  })
  linkService.setViewer(pdfViewer)

  let state: PdfViewState = { pageCount: 0, currentPage: 1, scalePercent: 100, matches: null }
  const update = (patch: Partial<PdfViewState>): void => {
    state = { ...state, ...patch }
    onChange(state)
  }
  eventBus.on('pagesinit', () => {
    pdfViewer.currentScaleValue = 'page-width'
    update({ pageCount: pdfViewer.pagesCount })
  })
  eventBus.on('scalechanging', ({ scale }: { scale: number }) => update({ scalePercent: Math.round(scale * 100) }))
  eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => update({ currentPage: pageNumber }))
  const onMatches = ({ matchesCount }: { matchesCount: { current: number; total: number } }) => update({ matches: matchesCount })
  eventBus.on('updatefindmatchescount', onMatches)
  eventBus.on('updatefindcontrolstate', onMatches)

  const loadingTask = pdfjsLib.getDocument({ url })
  if (options.onPassword) {
    const onPassword = options.onPassword
    loadingTask.onPassword = (updatePassword: (password: string) => void, reason: number) => {
      onPassword({
        incorrect: reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD,
        submit: (password) => updatePassword(password),
      })
    }
  }
  try {
    const document = await loadingTask.promise
    linkService.setDocument(document)
    pdfViewer.setDocument(document)
  } catch (error) {
    void loadingTask.destroy()
    throw error
  }

  const pinch = bindPdfPinch(pdfViewer)
  return {
    zoomIn: () => {
      pinch.reset()
      pdfViewer.currentScale = Math.min(MAX_SCALE, pdfViewer.currentScale * SCALE_STEP)
    },
    zoomOut: () => {
      pinch.reset()
      pdfViewer.currentScale = Math.max(MIN_SCALE, pdfViewer.currentScale / SCALE_STEP)
    },
    fitWidth: () => {
      pinch.reset()
      pdfViewer.currentScaleValue = 'page-width'
    },
    find: (query, options = {}) => {
      if (!query) {
        eventBus.dispatch('findbarclose', { source: pdfViewer })
        update({ matches: null })
        return
      }
      eventBus.dispatch('find', {
        source: pdfViewer,
        type: options.again ? 'again' : '',
        query,
        caseSensitive: false,
        entireWord: false,
        highlightAll: true,
        findPrevious: options.backwards === true,
        matchDiacritics: false,
      })
    },
    destroy: () => {
      pinch.destroy()
      pdfViewer.cleanup()
      void loadingTask.destroy()
    },
  }
}
