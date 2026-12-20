'use client'

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Maximize, RotateCcw } from 'lucide-react'
import styles from './profile-photo.module.css'

export type CropHandle = { file: () => Promise<File> }
const size = 768
const centered = { x: 0, y: 0, zoom: 1 }

export default function ProfilePhotoCropper({ src, disabled, cropRef }: {
  src: string
  disabled: boolean
  cropRef: Ref<CropHandle>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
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
    ctx.save()
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI)
    ctx.clip()
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, size * ((1 - w) / 2 + crop.x), size * ((1 - h) / 2 + crop.y), size * w, size * h)
    ctx.restore()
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

  // Keep the image centre within reach while allowing padding on any side.
  function limit(value: number, span: number) {
    return Math.sign(value) * Math.min(Math.abs(value), Math.max(.35, (span - 1) / 2))
  }

  function move(dx: number, dy: number) {
    setCrop(prev => ({ ...prev, x: limit(prev.x + dx, w), y: limit(prev.y + dy, h) }))
  }

  if (failed) return <p role="alert">Couldn’t open this photo for editing. Choose a JPEG, PNG or WebP from your device.</p>
  return (
    <fieldset className={styles.editor} disabled={disabled || !image}>
      <canvas width={size} height={size} ref={canvas} className={styles.preview}
        aria-label="Profile crop. Use arrow keys to move the photo." tabIndex={0}
        onKeyDown={event => {
          if (disabled || !image) return
          const delta: Record<string, [number, number]> = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, -.02], ArrowDown: [0, .02] }
          if (!delta[event.key]) return
          event.preventDefault()
          move(...delta[event.key])
        }}
        onPointerDown={event => {
          if (disabled || !image || !event.isPrimary) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
        }}
        onPointerMove={event => {
          const last = drag.current
          if (!last || last.id !== event.pointerId || disabled) return
          const side = event.currentTarget.getBoundingClientRect().width
          move((event.clientX - last.x) / side, (event.clientY - last.y) / side)
          last.x = event.clientX
          last.y = event.clientY
        }}
        onLostPointerCapture={() => { drag.current = null }}
      />
      <p>{image ? 'Drag to position or use the arrow keys.' : 'Preparing photo…'}</p>
      <label>Zoom
        <input type="range" min={fit} max={4} step="0.01" value={crop.zoom}
          onChange={event => {
            const zoom = event.target.valueAsNumber
            const ratio = zoom / crop.zoom
            setCrop({ x: limit(crop.x * ratio, w * ratio), y: limit(crop.y * ratio, h * ratio), zoom })
          }} />
        <output>{Math.round(crop.zoom * 100)}%</output>
      </label>
      <div>
        <button type="button" onClick={() => setCrop({ ...centered, zoom: fit })}><Maximize size={16} /> Fit whole photo</button>
        <button type="button" onClick={() => setCrop(centered)}><RotateCcw size={16} /> Reset</button>
      </div>
    </fieldset>
  )
}
