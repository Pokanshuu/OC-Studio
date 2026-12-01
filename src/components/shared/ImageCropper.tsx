'use client'

import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import Cropper from 'react-easy-crop'
import type { Area, Point } from 'react-easy-crop'
import { RotateCcw, RotateCw, Check, X, ZoomOut, ZoomIn, Loader2 } from 'lucide-react'
import { getCroppedBlob } from '@/lib/image-crop'
import 'react-easy-crop/react-easy-crop.css'
import { BTN_PRIMARY, CHIP, CHIP_ON, ICON_BTN_MD } from '@/lib/ui-tokens'
import { TitlebarDragStrip } from '@/components/shared/TitlebarDragStrip'

export interface CropRatioOption {
  /** 宽 / 高 */
  value: number
  label: string
}

/** 封面类 3:2 槽位可选的裁剪规格（头图 / 词条封面共用） */
export const COVER_CROP_RATIOS: CropRatioOption[] = [
  { value: 3 / 2, label: '3:2' },
  { value: 16 / 9, label: '16:9' },
  { value: 4 / 3, label: '4:3' },
  { value: 1, label: '1:1' },
  { value: 4 / 5, label: '4:5' },
]

interface ImageCropperProps {
  open: boolean
  src: string
  aspect: number
  shape?: 'rect' | 'round'
  loading?: boolean
  /**
   * 可选比例。给了就在裁剪器顶部出现一排分段按钮（封面这类槽位可以按
   * 3:2 / 16:9 / 1:1 等规格裁）；不给 = 只使用 `aspect`。
   */
  ratios?: CropRatioOption[]
  onComplete: (blob: Blob) => void
  onClose: () => void
}

export function ImageCropper({
  open,
  src,
  aspect,
  shape = 'rect',
  loading = false,
  ratios,
  onComplete,
  onClose,
}: ImageCropperProps) {
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null)
  /** 用户在这次裁剪里选的比例；没给 `ratios` 时始终等于 `aspect` */
  const [activeAspect, setActiveAspect] = useState(aspect)

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden'
      setCrop({ x: 0, y: 0 })
      setZoom(1)
      setRotation(0)
      setCroppedAreaPixels(null)
      setActiveAspect(aspect)
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [open, aspect])

  if (!open) return null

  if (typeof document === 'undefined') return null

  const handleConfirm = async () => {
    if (!croppedAreaPixels) return
    try {
      const blob = await getCroppedBlob(src, croppedAreaPixels, rotation)
      onComplete(blob)
    } catch {
      onClose()
    }
  }

  const handleReset = () => {
    setCrop({ x: 0, y: 0 })
    setZoom(1)
    setRotation(0)
  }

  return createPortal(
    <div className="pointer-events-auto fixed inset-0 z-[99999] flex flex-col bg-paper pt-[calc(var(--safe-top,0px)+var(--oc-titlebar-h))] pb-[var(--safe-bottom)]">
      <TitlebarDragStrip />
      {/* Header bar */}
      <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-base font-medium text-ink">裁剪图片</h2>
        <button
          onClick={onClose}
          className={ICON_BTN_MD}
        >
          <X size={20} strokeWidth={2} />
        </button>
      </div>

      {/* 比例：封面 / 头图这类槽位可以选别的规格；裁剪结果按所选比例输出 */}
      {ratios !== undefined && ratios.length > 1 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-4 py-2">
          <span className="mr-1 text-micro text-ink-faint">比例</span>
          {ratios.map((option) => {
            const selected = Math.abs(activeAspect - option.value) < 0.0001
            return (
              <button
                key={option.label}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setActiveAspect(option.value)
                  setCrop({ x: 0, y: 0 })
                  setZoom(1)
                  setRotation(0)
                  setCroppedAreaPixels(null)
                }}
                className={selected ? CHIP_ON : `${CHIP} transition-colors hover:text-ink`}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      ) : null}

      {/* Cropper area */}
      <div className="relative flex-1 bg-black/80">
        <Cropper
          image={src}
          crop={crop}
          zoom={zoom}
          rotation={rotation}
          aspect={activeAspect}
          cropShape={shape}
          showGrid
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onRotationChange={setRotation}
          onCropComplete={(_, areaPixels) => {
            setCroppedAreaPixels(areaPixels)
          }}
        />
        {/* HEIF 转换中覆盖层 */}
        {loading ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60">
            <Loader2 size={28} strokeWidth={2} className="animate-spin text-white/80 mb-2" />
            <span className="text-body leading-5 text-white/70">图片转换中…</span>
          </div>
        ) : null}
      </div>

      {/* Bottom toolbar — desktop */}
      <div className="hidden shrink-0 items-center border-t border-line px-4 py-3 md:flex">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRotation((r) => r - 90)}
            className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
          >
            <RotateCcw size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => r + 90)}
            className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
          >
            <RotateCw size={16} strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
          >
            重置
          </button>
        </div>

        <div className="flex flex-1 items-center justify-center gap-1.5">
          <ZoomOut size={16} strokeWidth={2} className="shrink-0 text-ink-muted" />
          <input
            type="range"
            min={1}
            max={3}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="h-8 w-32 appearance-none bg-transparent
              [&::-webkit-slider-runnable-track]:h-1
              [&::-webkit-slider-runnable-track]:rounded-item
              [&::-webkit-slider-runnable-track]:bg-line-hover
              [&::-webkit-slider-thumb]:appearance-none
              [&::-webkit-slider-thumb]:-mt-1
              [&::-webkit-slider-thumb]:h-3.5
              [&::-webkit-slider-thumb]:w-3.5
              [&::-webkit-slider-thumb]:rounded-full
              [&::-webkit-slider-thumb]:bg-ink
              [&::-webkit-slider-thumb]:border
              [&::-webkit-slider-thumb]:border-line
              [&::-moz-range-track]:h-1
              [&::-moz-range-track]:rounded-item
              [&::-moz-range-track]:bg-line-hover
              [&::-moz-range-thumb]:h-3.5
              [&::-moz-range-thumb]:w-3.5
              [&::-moz-range-thumb]:rounded-full
              [&::-moz-range-thumb]:bg-ink
              [&::-moz-range-thumb]:border-line"
          />
          <ZoomIn size={16} strokeWidth={2} className="shrink-0 text-ink-muted" />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={BTN_PRIMARY}
          >
            <Check size={16} strokeWidth={2} />
            <span>确认</span>
          </button>
        </div>
      </div>

      {/* Bottom toolbar — mobile */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-line px-4 py-3 md:hidden">
        <div className="flex items-center gap-1.5">
          <ZoomOut size={16} strokeWidth={2} className="shrink-0 text-ink-muted" />
          <input
            type="range"
            min={1}
            max={3}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="h-8 w-full appearance-none bg-transparent
              [&::-webkit-slider-runnable-track]:h-1
              [&::-webkit-slider-runnable-track]:rounded-item
              [&::-webkit-slider-runnable-track]:bg-line-hover
              [&::-webkit-slider-thumb]:appearance-none
              [&::-webkit-slider-thumb]:-mt-1
              [&::-webkit-slider-thumb]:h-3.5
              [&::-webkit-slider-thumb]:w-3.5
              [&::-webkit-slider-thumb]:rounded-full
              [&::-webkit-slider-thumb]:bg-ink
              [&::-webkit-slider-thumb]:border
              [&::-webkit-slider-thumb]:border-line
              [&::-moz-range-track]:h-1
              [&::-moz-range-track]:rounded-item
              [&::-moz-range-track]:bg-line-hover
              [&::-moz-range-thumb]:h-3.5
              [&::-moz-range-thumb]:w-3.5
              [&::-moz-range-thumb]:rounded-full
              [&::-moz-range-thumb]:bg-ink
              [&::-moz-range-thumb]:border-line"
          />
          <ZoomIn size={16} strokeWidth={2} className="shrink-0 text-ink-muted" />
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRotation((r) => r - 90)}
              className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
            >
              <RotateCcw size={16} strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => r + 90)}
              className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
            >
              <RotateCw size={16} strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
            >
              重置
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="touch-feedback flex h-8 items-center gap-1.5 px-3 text-ui text-ink-muted transition-colors hover:text-ink"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className={BTN_PRIMARY}
            >
              <Check size={16} strokeWidth={2} />
              <span>确认</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.getElementById('overlay-root') ?? document.body,
  )
}
