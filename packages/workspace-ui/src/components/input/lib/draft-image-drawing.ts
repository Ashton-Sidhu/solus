interface Point {
  x: number
  y: number
}

interface Stroke {
  points: Point[]
  width: number
  color: string | null
}

/** The transparent canvas holds marks only. Erasing never affects the photo. */
export class DraftImageDrawing {
  private strokes: Stroke[] = []
  private pointerId: number | null = null

  constructor(private readonly canvas: HTMLCanvasElement) {}

  get hasMarks(): boolean {
    return this.strokes.length > 0
  }

  start(event: PointerEvent, color: string | null): void {
    if (this.pointerId !== null || event.button !== 0) return
    this.canvas.setPointerCapture(event.pointerId)
    this.pointerId = event.pointerId
    const bounds = this.canvas.getBoundingClientRect()
    const point = this.point(event, bounds)
    const stroke = { color, width: (color ? 4 : 16) * this.canvas.width / bounds.width, points: [point] }
    this.strokes.push(stroke)
    this.paint(stroke, point, point)
  }

  move(event: PointerEvent): void {
    if (this.pointerId !== event.pointerId) return
    const stroke = this.strokes[this.strokes.length - 1]
    const point = this.point(event, this.canvas.getBoundingClientRect())
    this.paint(stroke, stroke.points[stroke.points.length - 1], point)
    stroke.points.push(point)
  }

  end(event: PointerEvent): void {
    if (this.pointerId === event.pointerId) this.pointerId = null
  }

  undo(): void {
    this.pointerId = null
    this.strokes.pop()
    this.canvas.getContext('2d')?.clearRect(0, 0, this.canvas.width, this.canvas.height)
    for (const stroke of this.strokes) {
      let previous = stroke.points[0]
      for (const point of stroke.points) {
        this.paint(stroke, previous, point)
        previous = point
      }
    }
  }

  async flatten(image: HTMLImageElement): Promise<Blob> {
    const output = document.createElement('canvas')
    output.width = this.canvas.width
    output.height = this.canvas.height
    const context = output.getContext('2d')
    if (!context) throw new Error('Could not edit this image.')
    context.drawImage(image, 0, 0)
    context.drawImage(this.canvas, 0, 0)
    return new Promise((resolve, reject) => {
      output.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Could not save the edited image.'))
      }, 'image/png')
    })
  }

  private point(event: PointerEvent, bounds: DOMRect): Point {
    return {
      x: (event.clientX - bounds.left) * this.canvas.width / bounds.width,
      y: (event.clientY - bounds.top) * this.canvas.height / bounds.height,
    }
  }

  private paint(stroke: Stroke, from: Point, to: Point): void {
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
