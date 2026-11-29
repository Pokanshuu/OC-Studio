'use client'

import { useSyncExternalStore } from 'react'
import { useSettings } from './settings'
import { EDITOR_LAYOUT_BREAKPOINT, resolveEditorLayout } from './editor-layout'

/**
 * 只按**断点档位**订阅窗口宽度，不按像素订阅。
 *
 * 以前 `getSnapshot` 返回 `window.innerWidth`：拖动窗口 / 最大化时每一像素都会让
 * 三个编辑器外壳重渲染一次，而且宽度跨过 768 / 1280 时会重挂 TipTap —— 表现为
 * 「拖着掉帧、最大化闪一下」。编辑器布局只认三档，档位内变化不产生任何渲染。
 */
type WidthBucket = 'narrow' | 'mid' | 'wide'

function bucketOf(width: number): WidthBucket {
  if (width < 768) return 'narrow'
  return width < EDITOR_LAYOUT_BREAKPOINT ? 'mid' : 'wide'
}

/**
 * resize 合帧 + 停手后再通知：拖动过程中跨断点不切布局，
 * 等用户松手 ~120ms 才切一次，避免 TipTap 在拖动中间重挂。
 */
function subscribe(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const onResize = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      onChange()
    }, 120)
  }
  window.addEventListener('resize', onResize)
  return () => {
    window.removeEventListener('resize', onResize)
    if (timer !== null) clearTimeout(timer)
  }
}

function getSnapshot(): WidthBucket {
  return bucketOf(window.innerWidth)
}

function getServerSnapshot(): WidthBucket {
  return 'wide'
}

/**
 * 当前应使用的编辑布局（跟随窗口宽度 + 设置）。
 *
 * 只负责「想要哪种布局」；是否马上切换由各编辑器决定：
 * 角色/事件/国家在正文未保存时先不切（切布局会重挂 TipTap），世界先 flush 草稿再切。
 */
export function useEditorLayout(): 'multi' | 'full' {
  const { settings } = useSettings()
  const bucket = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  if (bucket === 'narrow') return 'full'
  // 「自动」的断点与 `resolveEditorLayout` 共用一份常量；档位已经替我们判过，
  // 这里只需要把 wide / mid 映射成断点两侧的等价宽度。
  return resolveEditorLayout(
    settings.editorLayout,
    bucket === 'wide' ? EDITOR_LAYOUT_BREAKPOINT : EDITOR_LAYOUT_BREAKPOINT - 1,
  )
}
