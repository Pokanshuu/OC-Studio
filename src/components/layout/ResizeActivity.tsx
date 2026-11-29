'use client'

import { useEffect } from 'react'

/**
 * 窗口拖动 / 调整尺寸期间给 `<html>` 挂 `data-resizing`。
 *
 * `backdrop-blur` 在 WebView2 上每次尺寸变化都要重新栅格化，编辑器页头 / 工具栏
 * 又常驻 42 处模糊层 —— 拖动时这是掉帧的大头。CSS 只在 `data-resizing` 期间
 * 关掉模糊，停手 160ms 后恢复；视觉上只是拖动过程中背景短暂变实，停下来就回来。
 */
export function ResizeActivity() {
  useEffect(() => {
    const root = document.documentElement
    let timer: ReturnType<typeof setTimeout> | null = null

    const mark = (): void => {
      root.dataset.resizing = 'true'
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        delete root.dataset.resizing
      }, 160)
    }

    window.addEventListener('resize', mark, { passive: true })
    return () => {
      window.removeEventListener('resize', mark)
      if (timer !== null) clearTimeout(timer)
      delete root.dataset.resizing
    }
  }, [])

  return null
}
