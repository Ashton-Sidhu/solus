declare module 'pptx-browser' {
  export class PptxRenderer {
    readonly slidePaths: string[]
    readonly slideSize: { cx: number; cy: number }
    loadFiles(files: Record<string, Uint8Array>, progress?: (progress: number, message: string) => void, localFontsOnly?: boolean): Promise<void>
    renderSlide(index: number, canvas: HTMLCanvasElement, width: number): Promise<void>
    destroy(): void
  }
}
