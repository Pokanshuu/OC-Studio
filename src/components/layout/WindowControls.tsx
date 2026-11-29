'use client'

import { useState, useEffect } from 'react'
import { CloseGlyph, MaximizeGlyph, MinimizeGlyph, RestoreGlyph } from './window-glyphs'
import { WINDOW_BTN, WINDOW_BTN_CLOSE } from '@/lib/ui-tokens'
import { Tip } from '@/components/ui/tooltip'

/**
 * 应用窗口控制按钮（Tauri 环境下生效；浏览器里三个调用静默失败）。
 * 自己订阅最大化状态（Tauri resize 事件），因此不再需要外部 props。
 *
 * 版式照 Windows 11 的系统标题栏：
 * - `h-8 w-[46px]`、`rounded-none`：整条贴死窗口右上角（Fitts 定律 —— 鼠标甩到
 *   屏幕角落就该能点到关闭）。以前是 24×24 的圆角小方块 + 右缩 4px，角落点不到；
 * - 字形是系统画的那四个（见 `window-glyphs.tsx`），不是 lucide 的斜箭头；
 * - 关闭悬停是**实心红**：这是少数几个该打破「界面无色」的地方，用户靠那块红
 *   确认「我要关的是窗口」。
 *
 * macOS 不渲染这一组：系统红绿灯已经提供了同样的三个动作，见 globals.css 的
 * `[data-os='mac'] [data-window-controls]`（用 CSS 藏，不用 isMacOS() 判，
 * 否则首帧服务端与客户端不一致）。
 */
export function WindowControls() {
  const [isMaximized, setIsMaximized] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    let unlisten: (() => void) | undefined
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null

    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      const aw = getCurrentWindow()
      /** 每次 resize 都发 IPC 问「最大化了吗」会跟着拖动逐帧排队；停手 150ms 再问一次 */
      const sync = (): void => {
        void aw.isMaximized().then((maximized) => {
          if (!disposed) setIsMaximized(maximized)
        }).catch(() => {})
      }
      sync()
      aw.onResized(() => {
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = null
          sync()
        }, 150)
      }).then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      }).catch(() => {})
    })

    return () => {
      disposed = true
      if (timer !== null) clearTimeout(timer)
      unlisten?.()
    }
  }, [])

  const run = (action: 'minimize' | 'toggle' | 'close') => {
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => {
        const aw = getCurrentWindow()
        if (action === 'minimize') return aw.minimize()
        if (action === 'toggle') return aw.toggleMaximize()
        return aw.close()
      })
      .catch(() => {})
  }

  return (
    <div data-window-controls className="flex items-center gap-0">
      <Tip label="最小化">
        <button
          type="button"
          className={WINDOW_BTN}
          onClick={() => run('minimize')}
          aria-label="最小化"
        >
          <MinimizeGlyph />
        </button>
      </Tip>
      <Tip label={isMaximized ? '还原' : '最大化'}>
        <button
          type="button"
          className={WINDOW_BTN}
          onClick={() => run('toggle')}
          aria-label={isMaximized ? '还原' : '最大化'}
        >
          {isMaximized ? <RestoreGlyph /> : <MaximizeGlyph />}
        </button>
      </Tip>
      <Tip label="关闭">
        <button
          type="button"
          className={WINDOW_BTN_CLOSE}
          onClick={() => run('close')}
          aria-label="关闭"
        >
          <CloseGlyph />
        </button>
      </Tip>
    </div>
  )
}
