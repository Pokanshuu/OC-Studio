/**
 * 雷达图区块：**维度在编辑界面就地改**（不再跳设置、设置里也不再画维度面板）。
 *
 * 用 `react-dom/client` 直接挂载（项目没有 testing-library），断言的是
 * 角色 / aria 状态 / 真实渲染出的行与输入框，不是类名字符串。
 *
 * 行为契约（`docs/模板.md §6.11`）：
 * - 一根轴都没有时编辑器自动摊开，省一次「点一下才看见输入框」
 * - 有轴时默认只画图 / 表格，点加号才摊开
 * - 轴名是唯一键：空名 / 重名不提交（输入框标 `aria-invalid`）
 * - 没有 `onDimensionsChange` = 只读呈现（导出侧），不出现编辑入口
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { RadarBlock, type RadarBlockDimension } from '@/components/shared/template-blocks/RadarBlock'
import type { RadarDimensionSpec } from '@/lib/templates/types'

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}

let container: HTMLDivElement
let root: Root

function dimensionsOf(labels: readonly string[]): RadarBlockDimension[] {
  return labels.map((label) => ({ key: label, label, raw: '' }))
}

function render(onDimensionsChange?: (next: RadarDimensionSpec[]) => void): void {
  act(() => {
    root.render(
      createElement(RadarBlock, {
        dimensions: dimensionsOf(['力量', '敏捷', '智力']),
        scale: 10,
        defaultView: 'table',
        title: '能力图',
        onDimensionsChange,
      }),
    )
  })
}

function renderEmpty(onDimensionsChange?: (next: RadarDimensionSpec[]) => void): void {
  act(() => {
    root.render(
      createElement(RadarBlock, {
        dimensions: [],
        scale: 10,
        defaultView: 'table',
        title: '能力图',
        onDimensionsChange,
      }),
    )
  })
}

/** 同一个 root 上换 props 不会重置组件 state（编辑器的开合是「这一篇」的状态），场景之间要真卸载 */
function remount(): void {
  act(() => root.unmount())
  container.remove()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
}

/** 标题行里的加号键（图标按钮，靠 aria-label 找） */
function toggle(): HTMLButtonElement | undefined {
  return container.querySelector<HTMLButtonElement>('button[aria-label="添加维度"]') ?? undefined
}

function addInput(): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>('input[aria-label="新增轴名"]')
}

function axisInput(label: string): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>(`input[aria-label="轴名：${label}"]`)
}

function setValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 失焦提交（React 的 onBlur 走 focusout 委托） */
function blur(input: HTMLInputElement): void {
  act(() => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
}

function pressEnter(input: HTMLInputElement): void {
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined
})

describe('雷达图 · 维度就地编辑', () => {
  it('一根轴都没有时编辑器自动摊开；有轴时默认收起，点加号才摊开', () => {
    renderEmpty(vi.fn())
    expect(addInput()).not.toBeNull()

    remount()
    render(vi.fn())
    expect(addInput()).toBeNull()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false')
    // 加号键是常显的文字键「＋ 添加」，不是悬停才现的图标键
    expect(toggle()?.textContent).toContain('添加')

    act(() => toggle()?.click())
    expect(addInput()).not.toBeNull()
    expect(axisInput('力量')).not.toBeNull()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
  })

  it('输入轴名回车 = 追加到末尾', () => {
    const onChange = vi.fn()
    render(onChange)

    act(() => toggle()?.click())
    const input = addInput()
    expect(input).not.toBeNull()
    if (input === null) return

    setValue(input, '体质')
    pressEnter(input)

    expect(onChange).toHaveBeenCalledWith([
      { label: '力量' },
      { label: '敏捷' },
      { label: '智力' },
      { label: '体质' },
    ])
  })

  it('行内改名失焦提交；与已有轴重名 / 空名不提交并标 aria-invalid', () => {
    const onChange = vi.fn()
    render(onChange)

    act(() => toggle()?.click())
    const rename = axisInput('敏捷')
    expect(rename).not.toBeNull()
    if (rename === null) return

    setValue(rename, '灵巧')
    blur(rename)
    expect(onChange).toHaveBeenCalledWith([
      { label: '力量' },
      { label: '灵巧' },
      { label: '智力' },
    ])

    // 重名：输入框标红、一个回调都不发
    onChange.mockClear()
    const again = axisInput('力量')
    if (again === null) throw new Error('找不到力量这一行')
    setValue(again, '智力')
    blur(again)
    expect(onChange).not.toHaveBeenCalled()
    expect(again.getAttribute('aria-invalid')).toBe('true')

    // 空名同理
    setValue(again, '   ')
    blur(again)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('X 移除一行，只发剩下的轴', () => {
    const onChange = vi.fn()
    render(onChange)

    act(() => toggle()?.click())
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="移除 敏捷"]')
    expect(remove).not.toBeNull()
    act(() => remove?.click())

    expect(onChange).toHaveBeenCalledWith([{ label: '力量' }, { label: '智力' }])
  })

  it('图表视图只画图：不摆「至少 3 个」「N 个未填」这类说明文字', () => {
    render(vi.fn())
    const chart = container.querySelector<HTMLButtonElement>('button[aria-label="图表"]')
    expect(chart).not.toBeNull()
    act(() => chart?.click())

    expect(container.querySelector('svg')).not.toBeNull()
    const text = container.textContent ?? ''
    expect(text).not.toContain('未填')
    expect(text).not.toContain('至少')
    expect(text).not.toContain('超出')
  })

  it('没有 onDimensionsChange = 只读呈现，不出现编辑入口', () => {
    render(undefined)
    expect(toggle()).toBeUndefined()
    expect(addInput()).toBeNull()
    expect(axisInput('力量')).toBeNull()
  })
})
