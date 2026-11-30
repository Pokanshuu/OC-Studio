import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { StepTimeline } from '@/plugins/agent/components/chat/StepTimeline'
import type { AgentStep } from '@/plugins/agent/core/types'

/**
 * StepTimeline 的结构与展开规则。
 *
 * 自 Simple-Agent 回移（2026-12），按插件实现改写：
 * - oc_studio 没有 @testing-library/react，挂载走 `react-dom/client` + `act`
 *   （与本仓库 tests/ 里的既有模式一致）；
 * - 插件版是**条件渲染**：收起时 `.steps-list` / `.thinking-body` 不在 DOM
 *   （桌面版是常驻 DOM + `.collapse.open` 的 Grid 动画），断言改为看「在不在」；
 * - 插件版新增 `defaultOpen` prop（没有正文时默认摊开）。
 */

const call = (id: string) => ({
  id,
  name: 'read_file',
  args: '{}',
  status: 'done' as const,
  result: { content: 'ok', isError: false, durationMs: 1 },
})

const step = (
  index: number,
  content: string,
  reasoning = '',
  tools: AgentStep['toolCalls'] = [],
): AgentStep => ({ index, content, reasoning, toolCalls: tools })

// 挂载环境（react act 需要显式声明）
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let container: HTMLElement | null = null

async function mount(element: React.ReactElement) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(element)
  })
  return container as HTMLElement
}

async function rerender(element: React.ReactElement) {
  await act(async () => {
    root?.render(element)
  })
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  container?.remove()
  container = null
})

describe('StepTimeline 结构', () => {
  const steps: AgentStep[] = [
    step(0, '先看一眼', '想A', [call('c1')]),
    step(1, '再改一下', '想B', [call('c2')]),
  ]

  it('每个回合都是「思考 → 正文 → 工具调用」的顺序', async () => {
    const node = await mount(<StepTimeline steps={steps} streaming={false} defaultOpen />)
    const rows = Array.from(node.querySelectorAll('.trace-step'))
    expect(rows).toHaveLength(2)

    for (const [index, row] of rows.entries()) {
      const expectedReasoning = index === 0 ? '想A' : '想B'
      const reasoningLine = row.querySelector('.trace-reasoning .disclosure')
      expect(reasoningLine).not.toBeNull()
      // 收起状态下的 .count 是预览文本
      expect(row.querySelector('.trace-reasoning .count')?.textContent).toContain(expectedReasoning)

      const card = row.querySelector('.tool-card')
      expect(card).not.toBeNull()

      // 思考在卡片之前（compareDocumentPosition：FOLLOWING 表示 card 在后）
      const position = (reasoningLine as Node).compareDocumentPosition(card as Node)
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      // 正文也在卡片之前
      const text = row.querySelector('.trace-text')
      expect(text).not.toBeNull()
      expect(text!.textContent).toContain(index === 0 ? '先看一眼' : '再改一下')
      expect(
        (text as Node).compareDocumentPosition(card as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('默认收起；一轮在跑时展开，结束后回到 defaultOpen', async () => {
    const node = await mount(<StepTimeline steps={steps} streaming={false} />)
    // 插件版是条件渲染：收起时列表不在 DOM
    expect(node.querySelector('.steps')).not.toBeNull()
    expect(node.querySelector('.steps-list')).toBeNull()

    await rerender(<StepTimeline steps={steps} streaming />)
    expect(node.querySelector('.steps-list')).not.toBeNull()

    await rerender(<StepTimeline steps={steps} streaming={false} />)
    expect(node.querySelector('.steps-list')).toBeNull()
  })

  it('defaultOpen 时初始就是摊开的（插件特有 prop）', async () => {
    const node = await mount(<StepTimeline steps={steps} streaming={false} defaultOpen />)
    expect(node.querySelector('.steps-list')).not.toBeNull()
  })

  it('用户点过之后听用户的', async () => {
    const node = await mount(<StepTimeline steps={steps} streaming={false} />)
    const header = node.querySelector('.disclosure') as HTMLElement
    expect(header).not.toBeNull()

    await act(async () => {
      header.click()
    })
    expect(node.querySelector('.steps-list')).not.toBeNull()

    await act(async () => {
      ;(node.querySelector('.disclosure') as HTMLElement).click()
    })
    expect(node.querySelector('.steps-list')).toBeNull()
  })

  it('正在想的那一轮展开，想完折叠', async () => {
    const liveSteps = [step(0, '', '想A'), step(1, '', '想B')]
    const node = await mount(<StepTimeline steps={liveSteps} streaming />)
    const rows = Array.from(node.querySelectorAll('.trace-step'))
    expect(rows).toHaveLength(2)
    // 只有最后一条在展开（那一轮还在想）：.thinking-body 是条件渲染
    expect(rows[0]?.querySelector('.thinking-body')).toBeNull()
    expect(rows[1]?.querySelector('.thinking-body')?.textContent).toContain('想B')

    await rerender(<StepTimeline steps={liveSteps} streaming={false} />)
    const after = Array.from(node.querySelectorAll('.trace-step'))
    expect(after.every((row) => row.querySelector('.thinking-body') === null)).toBe(true)
  })

  it('思考行可单独展开，展开后显示全文', async () => {
    const node = await mount(<StepTimeline steps={steps} streaming={false} />)
    // 先摊开时间线，再展开第一行的思考
    await act(async () => {
      ;(node.querySelector('.steps > .disclosure') as HTMLElement).click()
    })

    const line = node.querySelector('.trace-reasoning .disclosure') as HTMLElement
    expect(line).not.toBeNull()

    await act(async () => {
      line.click()
    })
    const body = node.querySelector('.trace-reasoning .thinking-body')
    expect(body?.textContent).toContain('想A')
  })

  it('没有回合时不渲染', async () => {
    const node = await mount(<StepTimeline steps={[]} streaming={false} />)
    expect(node.innerHTML).toBe('')
  })
})
