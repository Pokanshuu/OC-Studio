/**
 * 列表「单击即打开」的选中语义：**打开不留选中态**。
 *
 * 桌面列表以前是「单击 = 选中 + 打开，选中态留给回来时看」，从编辑器回列表会留一圈
 * 内线，看起来像「刚才那一下没点开」。现在的契约：
 * - 单击 = 只打开，进选中集为空（回来不亮）
 * - Ctrl / ⌘ 单击 = 只切换选中，不打开
 * - Shift 单击 = 从锚点扩选，不打开
 *
 * 用 `react-dom/client` 直接挂载 hook（项目没有 testing-library），断言的是
 * hook 暴露的状态，不是 DOM 类名。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useListNavigation, type ListNavigation } from '@/lib/use-list-navigation'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

let container: HTMLDivElement
let root: Root
/** 最近一次提交后的 hook 返回值（在 effect 里取，不在 render 里写全局） */
let nav: ListNavigation<number> | null = null

function Harness({ ids, onOpen }: { ids: number[]; onOpen: (id: number) => void }) {
  const current = useListNavigation<number>({ ids, onOpen })
  useEffect(() => {
    nav = current
  })
  return createElement(
    'div',
    { ...current.containerProps },
    ids.map((id) => createElement('div', { key: id, ...current.itemProps(id) }, `#${id}`)),
  )
}

function mount(ids: number[], onOpen = vi.fn()): void {
  act(() => {
    root.render(createElement(Harness, { ids, onOpen }))
  })
}

function item(index: number): HTMLElement {
  const element = container.querySelectorAll<HTMLElement>('[data-list-item]')[index]
  if (!element) throw new Error(`找不到第 ${index} 个列表项`)
  return element
}

function click(index: number, init: MouseEventInit = {}): void {
  act(() => {
    item(index).dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }))
  })
}

function selected(): number[] {
  return [...(nav?.selectedIds ?? [])].sort((a, b) => a - b)
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  nav = null
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined
})

describe('列表单击语义', () => {
  it('单击 = 打开，但不进选中集（回来不亮那一圈）', () => {
    const onOpen = vi.fn()
    mount([1, 2, 3], onOpen)

    click(1)

    expect(onOpen).toHaveBeenCalledWith(2)
    expect(selected()).toEqual([])
    // 焦点项仍然记得是哪一项：Delete / 右键 / 方向键从它继续
    expect(nav?.focusedId).toBe(2)
  })

  it('打开之后同一列表重渲染，仍然没有选中项', () => {
    const onOpen = vi.fn()
    mount([1, 2, 3], onOpen)

    click(0)
    // 模拟「从编辑器回来」：列表用同一批 ids 重新渲染，state 不重置
    mount([1, 2, 3], onOpen)

    expect(selected()).toEqual([])
  })

  it('Ctrl 单击只切换选中，不打开', () => {
    const onOpen = vi.fn()
    mount([1, 2, 3], onOpen)

    click(1, { ctrlKey: true })
    expect(onOpen).not.toHaveBeenCalled()
    expect(selected()).toEqual([2])

    click(1, { ctrlKey: true })
    expect(selected()).toEqual([])
  })

  it('Shift 单击从锚点扩选，不打开', () => {
    const onOpen = vi.fn()
    mount([1, 2, 3, 4], onOpen)

    // 先 Ctrl 单击建立锚点（不打开）
    click(0, { ctrlKey: true })
    click(2, { shiftKey: true })

    expect(onOpen).not.toHaveBeenCalled()
    expect(selected()).toEqual([1, 2, 3])
  })

  it('单击会清掉之前的多选：打开是「离开这一屏」，不该带着旧选中回来', () => {
    const onOpen = vi.fn()
    mount([1, 2, 3], onOpen)

    click(0, { ctrlKey: true })
    click(1, { ctrlKey: true })
    expect(selected()).toEqual([1, 2])

    click(2)
    expect(onOpen).toHaveBeenCalledWith(3)
    expect(selected()).toEqual([])
  })
})
