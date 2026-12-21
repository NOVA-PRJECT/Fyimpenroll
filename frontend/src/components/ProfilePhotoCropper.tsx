'use client'

import { useEffect, useImperativeHandle, useRef, useState, type PointerEvent, type Ref } from 'react'
import { Maximize, RotateCcw } from 'lucide-react'
import styles from './profile-photo.module.css'

export type CropHandle = { file: () => Promise<File> }
type Point = { x: number; y: number }

// Positions are fractions of the crop square, relative to its centre.
function gesture(points: Map<number, Point>) {
  const [a, b] = Array.from(points.values())
  if (!b) return { ...a, distance: 0 }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(b.x - a.x, b.y - a.y) }
}

const size = 768
const centered = { x: 0, y: 0, zoom: 1 }

export default function ProfilePhotoCropper({ src, disabled, cropRef }: {
  src: string
  disabled: boolean
  cropRef: Ref<CropHandle>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const thumbnail = useRef<HTMLCanvasElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const [image, setImage] = useState<HTMLImageElement>()
  const [failed, setFailed] = useState(false)
  const [crop, setCrop] = useState(centered)

  useEffect(() => {
    const photo = new Image()
    photo.crossOrigin = 'anonymous'
    photo.onload = () => setImage(photo)
    photo.onerror = () => setFailed(true)
    photo.src = src
    return () => { photo.onload = photo.onerror = null }
  }, [src])

  // Zoom 1 fills the square. Fit places even the farthest corners inside the circle.
  const width = image?.naturalWidth || 1
  const height = image?.naturalHeight || 1
  const fit = Math.min(width, height) / Math.hypot(width, height)
  const scale = crop.zoom / Math.min(width, height)
  const w = width * scale
  const h = height * scale

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx || !image) return
    ctx.fillStyle = '#f1f5f9'
    ctx.fillRect(0, 0, size, size)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, size * ((1 - w) / 2 + crop.x), size * ((1 - h) / 2 + crop.y), size * w, size * h)
    const small = thumbnail.current
    if (small) small.getContext('2d')?.drawImage(ctx.canvas, 0, 0, small.width, small.height)
  }, [crop, image, w, h])

  useImperativeHandle(cropRef, () => ({
    file: () => new Promise<File>((resolve, reject) => {
      if (!canvas.current || !image) {
        reject(new Error(failed ? 'Choose a readable photo to continue.' : 'Wait for the photo to load.'))
        return
      }
      canvas.current.toBlob(blob => {
        if (blob) resolve(new File([blob], 'profile.png', { type: 'image/png' }))
        else reject(new Error('Could not prepare your photo. Try another image.'))
      }, 'image/png')
    }),
  }), [image, failed])

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width - .5, y: (event.clientY - rect.top) / rect.height - .5 }
  }

  function transform(from: Point, to: Point, factor: number) {
    setCrop(prev => {
      const zoom = Math.min(4, Math.max(fit, prev.zoom * factor))
      // Keep the photo under the midpoint of a pinch as the fingers move.
      function offset(axis: keyof Point, length: number) {
        const value = to[axis] + (prev[axis] - from[axis]) * zoom / prev.zoom
        const max = Math.abs(length * zoom / Math.min(width, height) - 1) / 2
        return Math.min(max, Math.max(-max, value))
      }
      return { x: offset('x', width), y: offset('y', height), zoom }
    })
  }

  if (failed) return <p role="alert">Couldn’t open this photo for editing. Choose a JPEG, PNG or WebP from your device.</p>
  return (
    <fieldset className={styles.editor} disabled={disabled || !image}>
      <div className={styles.frame}>
        <canvas width={size} height={size} ref={canvas} className={styles.preview}
          aria-label="Profile crop. Use arrow keys to move the photo." tabIndex={0}
          onKeyDown={event => {
            if (disabled || !image) return
            const delta: Record<string, [number, number]> = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, -.02], ArrowDown: [0, .02] }
            if (!delta[event.key]) return
            event.preventDefault()
            const [x, y] = delta[event.key]
            transform(centered, { x, y }, 1)
          }}
          onPointerDown={event => {
            if (disabled || !image || pointers.current.size >= 2 || event.button !== 0) return
            event.currentTarget.setPointerCapture(event.pointerId)
            pointers.current.set(event.pointerId, point(event))
          }}
          onPointerMove={event => {
            const active = pointers.current
            if (disabled || !active.has(event.pointerId)) return
            const before = gesture(active)
            active.set(event.pointerId, point(event))
            const after = gesture(active)
            transform(before, after, before.distance ? after.distance / before.distance : 1)
          }}
          onLostPointerCapture={event => { pointers.current.delete(event.pointerId) }}
        />
      </div>
      <div className={styles.guidance}>
        <canvas ref={thumbnail} width={144} height={144} aria-label="Circular profile preview" />
        <p>{image ? 'Drag to move. Pinch or use the slider to zoom.' : 'Preparing photo…'}</p>
      </div>
      <label>Zoom
        <input type="range" min={fit} max={4} step="0.01" value={crop.zoom}
          onChange={event => transform(centered, centered, event.target.valueAsNumber / crop.zoom)} />
        <output>{Math.round(crop.zoom * 100)}%</output>
      </label>
      <div className={styles.tools}>
        <button type="button" onClick={() => setCrop({ ...centered, zoom: fit })}><Maximize size={16} /> Fit whole photo</button>
        <button type="button" onClick={() => setCrop(centered)}><RotateCcw size={16} /> Reset</button>
      </div>
    </fieldset>
  )
}
