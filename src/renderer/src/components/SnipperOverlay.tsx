import React, { useEffect, useRef, useState } from 'react'
import type { SnipperInitPayload } from '../../../shared/types'

interface SelectionRect {
  startX: number
  startY: number
  currentX: number
  currentY: number
}

export const SnipperOverlay: React.FC = () => {
  const [initData, setInitData] = useState<SnipperInitPayload | null>(null)
  const [rect, setRect] = useState<SelectionRect | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const imgRef = useRef<HTMLImageElement | null>(null)

  useEffect(() => {
    const unsub = window.copilotApi.onSnipperInit((payload) => {
      setInitData(payload)
    })

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        void window.copilotApi.cancelSnip()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      unsub()
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const normalizedBox = rect
    ? {
        x: Math.min(rect.startX, rect.currentX),
        y: Math.min(rect.startY, rect.currentY),
        width: Math.abs(rect.currentX - rect.startX),
        height: Math.abs(rect.currentY - rect.startY)
      }
    : null

  const handleMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    setIsDragging(true)
    setRect({
      startX: e.clientX,
      startY: e.clientY,
      currentX: e.clientX,
      currentY: e.clientY
    })
  }

  const handleMouseMove = (e: React.MouseEvent): void => {
    if (!isDragging || !rect) return
    setRect({
      ...rect,
      currentX: e.clientX,
      currentY: e.clientY
    })
  }

  const handleMouseUp = async (): Promise<void> => {
    if (!isDragging || !normalizedBox || !imgRef.current) {
      setIsDragging(false)
      return
    }
    setIsDragging(false)

    if (normalizedBox.width < 12 || normalizedBox.height < 12) {
      setRect(null)
      return
    }

    const img = imgRef.current
    const scaleX = img.naturalWidth / Math.max(1, window.innerWidth)
    const scaleY = img.naturalHeight / Math.max(1, window.innerHeight)

    const cropX = Math.max(0, Math.round(normalizedBox.x * scaleX))
    const cropY = Math.max(0, Math.round(normalizedBox.y * scaleY))
    const cropW = Math.max(1, Math.round(normalizedBox.width * scaleX))
    const cropH = Math.max(1, Math.round(normalizedBox.height * scaleY))

    const canvas = document.createElement('canvas')
    canvas.width = cropW
    canvas.height = cropH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      await window.copilotApi.cancelSnip()
      return
    }

    ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH)
    const croppedDataUrl = canvas.toDataURL('image/png')
    await window.copilotApi.submitSnipCrop(croppedDataUrl)
  }

  return (
    <div
      className="fixed inset-0 cursor-crosshair overflow-hidden bg-black/50"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={() => void handleMouseUp()}
    >
      {initData && (
        <img
          ref={imgRef}
          src={initData.screenshotDataUrl}
          alt=""
          draggable={false}
          className="pointer-events-none h-full w-full object-fill opacity-95"
        />
      )}

      {/* Dimmed overlay mask */}
      <div className="pointer-events-none fixed inset-0 bg-slate-950/45" />

      {/* Crisp highlighted crop window */}
      {normalizedBox && normalizedBox.width > 2 && normalizedBox.height > 2 && initData && (
        <div
          className="pointer-events-none fixed overflow-hidden border-2 border-sky-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]"
          style={{
            left: normalizedBox.x,
            top: normalizedBox.y,
            width: normalizedBox.width,
            height: normalizedBox.height
          }}
        >
          <img
            src={initData.screenshotDataUrl}
            alt=""
            draggable={false}
            className="max-w-none"
            style={{
              width: window.innerWidth,
              height: window.innerHeight,
              transform: `translate(-${normalizedBox.x}px, -${normalizedBox.y}px)`
            }}
          />
          <div className="absolute bottom-1 right-1 rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
            {Math.round(normalizedBox.width)} × {Math.round(normalizedBox.height)}
          </div>
        </div>
      )}

      {/* Instruction pill */}
      <div className="pointer-events-none fixed left-1/2 top-5 -translate-x-1/2 rounded-full border border-white/15 bg-slate-950/90 px-4 py-1.5 text-xs font-medium text-slate-200 shadow-xl backdrop-blur">
        Drag to select coding problem or diagram · Release to capture ·{' '}
        <span className="text-sky-400">Esc</span> to cancel
      </div>
    </div>
  )
}
