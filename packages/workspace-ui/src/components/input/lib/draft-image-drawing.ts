export type DrawingTool = 'draw' | 'arrow' | 'text' | 'erase'

/** The font size of a label in CSS pixels. The label input in the preview uses the same size. */
export const LABEL_SIZE = 15

/**
 * A label is a white note with dark text, readable over any image. These are the note's
 * measures for a font size; the label input uses them too, so the typed label and the drawn one match.
 */
export function labelBox(size: number) {
  return { paddingX: size * 2 / 3, height: size * 2, radius: size * 0.4 }
}

/**
 * Where the label input opens over the image, in CSS pixels from its top-left corner:
 * the caret at the click, and the note inside the image, as addLabel puts it.
 */
export function labelInputPlacement(bounds: DOMRect, clientX: number, clientY: number) {
  const { paddingX, height } = labelBox(LABEL_SIZE)
  // Near the right edge, keep room to type a short label. The drawn label moves left to fit as well.
  const left = Math.max(0, Math.min(clientX - bounds.left - paddingX, bounds.width - LABEL_SIZE * 8))
  const top = Math.max(0, Math.min(clientY - bounds.top - height / 2, bounds.height - height))
  return { left, top, maxWidth: bounds.width - left }
}

/**
 * The size of the drawing canvases. They are at least as sharp as the screen shows the image,
 * so marks do not look soft when a small image is shown large. Save scales them to the image's size.
 */
export function drawingCanvasSize(image: HTMLImageElement, natural: { width: number; height: number }) {
  const factor = Math.max(1, Math.ceil(image.clientWidth * window.devicePixelRatio / natural.width))
  return { width: natural.width * factor, height: natural.height * factor }
}

interface Point {
  x: number
  y: number
}

interface Stroke {
  kind: 'stroke'
  points: Point[]
  width: number
  color: string | null
}

interface Arrow {
  kind: 'arrow'
  points: [Point, Point, Point, Point]
  width: number
  color: string
}

interface Label {
  kind: 'label'
  /** The top-left corner of the note. */
  point: Point
  text: string
  size: number
  /** The width of the note. */
  width: number
  font: string
}

type Mark = Stroke | Arrow | Label
type Edit = Mark | { kind: 'remove'; mark: Arrow | Label }

export class DraftImageDrawing {
  private edits: Edit[] = []
  private gesture: { pointerId: number; stroke: Stroke } | { pointerId: number; from: Point; color: string } | null = null

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly preview: HTMLCanvasElement,
  ) {}

  get hasMarks(): boolean {
    return this.edits.length > 0
  }

  get isDrawing(): boolean {
    return this.gesture !== null
  }

  start(event: PointerEvent, tool: DrawingTool, color: string): void {
    if (this.gesture || event.button !== 0 || tool === 'text') return
    const point = this.point(event)
    const scale = this.scale()
    if (tool === 'erase') {
      const hit = this.visibleMarks().findLast((mark) => this.hits(mark, point, 8 * scale))
      if (hit?.kind === 'arrow' || hit?.kind === 'label') {
        this.edits.push({ kind: 'remove', mark: hit })
        this.repaint()
        return
      }
    }
    this.canvas.setPointerCapture(event.pointerId)
    if (tool === 'arrow') {
      this.gesture = { pointerId: event.pointerId, from: point, color }
      return
    }
    const stroke: Stroke = {
      kind: 'stroke', color: tool === 'erase' ? null : color, width: (tool === 'erase' ? 16 : 4) * scale,
      points: [point],
    }
    this.gesture = { pointerId: event.pointerId, stroke }
    this.edits.push(stroke)
    this.paintSegment(stroke, point, point)
  }

  move(event: PointerEvent): void {
    const gesture = this.gesture
    if (gesture?.pointerId !== event.pointerId) return
    const point = this.point(event)
    if ('stroke' in gesture) {
      const { stroke } = gesture
      this.paintSegment(stroke, stroke.points[stroke.points.length - 1], point)
      stroke.points.push(point)
    } else {
      const context = this.clear(this.preview)
      const arrow = this.arrow(gesture.from, point, gesture.color)
      if (context && arrow) this.paintArrow(context, arrow)
    }
  }

  end(event: PointerEvent): void {
    const gesture = this.gesture
    if (gesture?.pointerId !== event.pointerId) return
    if ('stroke' in gesture) {
      if (event.type === 'pointerup') this.move(event)
    } else {
      this.clear(this.preview)
      const context = this.canvas.getContext('2d')
      const arrow = event.type === 'pointerup' && this.arrow(gesture.from, this.point(event), gesture.color)
      if (context && arrow) {
        this.edits.push(arrow)
        this.paintArrow(context, arrow)
      }
    }
    this.gesture = null
  }

  /** Puts the label so that its text starts at the point, centered on it vertically, as the input showed it. */
  addLabel(event: Pick<PointerEvent, 'clientX' | 'clientY'>, value: string): void {
    const context = this.canvas.getContext('2d')
    const text = value.trim()
    if (!context || !text) return
    const size = LABEL_SIZE * this.scale()
    const { paddingX, height } = labelBox(size)
    const font = `500 ${size}px ${getComputedStyle(this.canvas).fontFamily || 'sans-serif'}`
    context.font = font
    const width = Math.min(context.measureText(text).width + paddingX * 2, this.canvas.width)
    const click = this.point(event)
    const point = {
      x: Math.max(0, Math.min(click.x - paddingX, this.canvas.width - width)),
      y: Math.max(0, Math.min(click.y - height / 2, this.canvas.height - height)),
    }
    const label: Label = { kind: 'label', point, text, size, width, font }
    this.edits.push(label)
    this.paintLabel(context, label)
  }

  undo(): void {
    const isArrowDraft = this.gesture && 'from' in this.gesture
    this.gesture = null
    this.clear(this.preview)
    if (isArrowDraft) return
    this.edits.pop()
    this.repaint()
  }

  async flatten(image: HTMLImageElement): Promise<Blob> {
    const output = document.createElement('canvas')
    output.width = image.naturalWidth
    output.height = image.naturalHeight
    const context = output.getContext('2d')
    if (!context) throw new Error('Could not edit this image.')
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, output.width, output.height)
    context.drawImage(this.canvas, 0, 0, output.width, output.height)
    return new Promise((resolve, reject) => {
      output.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Could not save the edited image.'))
      }, 'image/png')
    })
  }

  private clear(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
    const context = canvas.getContext('2d')
    context?.clearRect(0, 0, canvas.width, canvas.height)
    return context
  }

  private visibleMarks(): Mark[] {
    const removed = new Set(this.edits.flatMap((edit) => edit.kind === 'remove' ? [edit.mark] : []))
    return this.edits.filter((edit): edit is Mark => edit.kind !== 'remove' &&
      (edit.kind === 'stroke' || !removed.has(edit)))
  }

  private repaint(): void {
    const context = this.clear(this.canvas)
    if (!context) return
    for (const mark of this.visibleMarks()) {
      if (mark.kind === 'label') this.paintLabel(context, mark)
      else if (mark.kind === 'arrow') this.paintArrow(context, mark)
      else {
        let previous = mark.points[0]
        for (const point of mark.points) {
          this.paintSegment(mark, previous, point)
          previous = point
        }
      }
    }
  }

  private scale(): number {
    return this.canvas.width / this.canvas.getBoundingClientRect().width
  }

  private point(event: Pick<PointerEvent, 'clientX' | 'clientY'>): Point {
    const bounds = this.canvas.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(this.canvas.width, (event.clientX - bounds.left) * this.canvas.width / bounds.width)),
      y: Math.max(0, Math.min(this.canvas.height, (event.clientY - bounds.top) * this.canvas.height / bounds.height)),
    }
  }

  private arrow(from: Point, to: Point, color: string): Arrow | null {
    const scale = this.scale()
    const distance = Math.hypot(to.x - from.x, to.y - from.y)
    if (distance < 6 * scale) return null
    const angle = Math.atan2(to.y - from.y, to.x - from.x)
    const length = Math.min(16 * scale, distance / 2)
    const wing = (offset: number) => ({
      x: to.x - length * Math.cos(angle + offset),
      y: to.y - length * Math.sin(angle + offset),
    })
    return { kind: 'arrow', color, width: 4 * scale, points: [from, to, wing(-Math.PI / 6), wing(Math.PI / 6)] }
  }

  private arrowPath(context: CanvasRenderingContext2D, arrow: Arrow): void {
    const [from, tip, left, right] = arrow.points
    context.beginPath()
    context.moveTo(from.x, from.y)
    context.lineTo(tip.x, tip.y)
    context.moveTo(left.x, left.y)
    context.lineTo(tip.x, tip.y)
    context.lineTo(right.x, right.y)
  }

  private hits(mark: Mark, point: Point, tolerance: number): boolean {
    if (mark.kind === 'stroke') return false
    if (mark.kind === 'label') {
      return point.x >= mark.point.x - tolerance && point.x <= mark.point.x + mark.width + tolerance &&
        point.y >= mark.point.y - tolerance && point.y <= mark.point.y + labelBox(mark.size).height + tolerance
    }
    const context = this.canvas.getContext('2d')
    if (!context) return false
    this.arrowPath(context, mark)
    context.lineWidth = mark.width + tolerance * 2
    return context.isPointInStroke(point.x, point.y)
  }

  private paintArrow(context: CanvasRenderingContext2D, arrow: Arrow): void {
    context.globalCompositeOperation = 'source-over'
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.lineWidth = arrow.width
    context.strokeStyle = arrow.color
    this.arrowPath(context, arrow)
    context.stroke()
  }

  private paintLabel(context: CanvasRenderingContext2D, label: Label): void {
    const { paddingX, height, radius } = labelBox(label.size)
    const { x, y } = label.point
    const pixel = label.size / LABEL_SIZE
    context.save()
    context.globalCompositeOperation = 'source-over'
    context.shadowColor = 'rgba(0, 0, 0, 0.18)'
    context.shadowBlur = 6 * pixel
    context.shadowOffsetY = 2 * pixel
    context.fillStyle = '#ffffff'
    context.beginPath()
    context.roundRect(x, y, label.width, height, radius)
    context.fill()
    context.shadowColor = 'transparent'
    context.lineWidth = pixel
    context.strokeStyle = 'rgba(0, 0, 0, 0.12)'
    context.beginPath()
    context.roundRect(x + pixel / 2, y + pixel / 2, label.width - pixel, height - pixel, radius)
    context.stroke()
    context.font = label.font
    context.textBaseline = 'middle'
    context.fillStyle = '#1c1917'
    context.fillText(label.text, x + paddingX, y + height / 2, label.width - paddingX * 2)
    context.restore()
  }

  private paintSegment(stroke: Stroke, from: Point, to: Point): void {
    const context = this.canvas.getContext('2d')
    if (!context) return
    context.globalCompositeOperation = stroke.color ? 'source-over' : 'destination-out'
    context.lineCap = 'round'
    context.lineWidth = stroke.width
    context.strokeStyle = context.fillStyle = stroke.color ?? '#000'
    context.beginPath()
    if (from.x === to.x && from.y === to.y) {
      context.arc(to.x, to.y, stroke.width / 2, 0, 2 * Math.PI)
      context.fill()
    } else {
      context.moveTo(from.x, from.y)
      context.lineTo(to.x, to.y)
      context.stroke()
    }
  }
}
