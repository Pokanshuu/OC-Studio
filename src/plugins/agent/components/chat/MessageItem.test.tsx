import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { MessageItem } from '@/plugins/agent/components/chat/MessageItem'
import { resolveLang, tFor } from '@/plugins/agent/i18n'
import type { AgentStep, Message } from '@/plugins/agent/core/types'

/**
 * MessageItem 的摆放与降级规则。
 *
 * 自 Simple-Agent 回移（2026-12），按插件实现改写：
 * - oc_studio 没有 @testing-library/react，挂载走 `react-dom/client` + `act`
 *   （与本仓库 tests/ 里的既有模式一致）；
 * - 插件版 StepTimeline / ThinkingPanel 是**条件渲染**（不是 CSS 折叠），
 *   且新增 `defaultOpen`（没有正文时默认摊开）；
 * - 插件版在「跑完了但没有正文」时渲染 `msg.noAnswer` 提示。
 */

const call = (id: string) => ({
  id,
  name: 'read_file',
  args: '{"path":"a.ts"}',
  status: 'done' as const,
  result: { content: 'ok', isError: false, durationMs: 1 },
})

const step = (
  index: number,
  content: string,
  reasoning = '',
  tools: AgentStep['toolCalls'] = [],
): AgentStep => ({ index, content, reasoning, toolCalls: tools })

const message = (steps: AgentStep[], content: string): Message => ({
  id: 'm1',
  conversationId: 'c1',
  parentId: '',
  variantIndex: 0,
  active: true,
  role: 'assistant',
  content,
  attachments: [],
  reasoning: null,
  steps,
  status: 'DONE',
  errorMessage: null,
  model: 'test',
  thinkingMs: 1000,
  ttftMs: null,
  tps: null,
  tokensIn: null,
  tokensOut: null,
  createdAt: 0,
})

// 挂载环境（react act 需要显式声明）
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let container: HTMLElement | null = null

async function renderMessage(steps: AgentStep[], content: string, role: 'assistant' | 'user' = 'assistant') {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  const props = {
    message: { ...message(steps, content), role },
    variantIndex: 1,
    variantTotal: 1,
    streaming: false,
    canRewrite: false,
  }
  await act(async () => {
    root?.render(<MessageItem {...props} />)
  })
  return container as HTMLElement
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  container?.remove()
  container = null
})

describe('MessageItem 顺序', () => {
  it('轨迹在思考之前，思考在正文之前', async () => {
    const steps = [
      step(0, '先读一下', '想A', [call('c1')]),
      step(1, '答案在这里', '想B'),
    ]
    const node = await renderMessage(steps, '答案在这里')

    const trace = node.querySelector('.assistant-body > .steps')
    const thinking = node.querySelector('.assistant-body > .thinking')
    const body = node.querySelector('.assistant-body > .md, .assistant-body > .md-exit')

    expect(trace).not.toBeNull()
    expect(thinking).not.toBeNull()
    expect(body).not.toBeNull()

    // trace → thinking → body
    expect(
      (trace as Node).compareDocumentPosition(thinking as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      (thinking as Node).compareDocumentPosition(body as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('答案回合的正文不会在轨迹里重复出现', async () => {
    const steps = [
      step(0, '先读一下', '想A', [call('c1')]),
      step(1, '答案在这里', '想B'),
    ]
    const node = await renderMessage(steps, '答案在这里')

    const trace = node.querySelector('.assistant-body > .steps') as HTMLElement
    expect(trace).not.toBeNull()
    // 插件版默认收起（有正文）：点开头部后再核对内容
    await act(async () => {
      ;(trace.querySelector<HTMLElement>('.disclosure'))?.click()
    })
    const list = trace.querySelector('.steps-list')
    expect(list).not.toBeNull()
    expect(trace.textContent).toContain('先读一下')
    expect(trace.textContent).not.toContain('答案在这里')
  })

  it('只有一步且没有工具调用时，不渲染轨迹', async () => {
    const node = await renderMessage([step(0, '普通回复', '想')], '普通回复')
    expect(node.querySelector('.steps')).toBeNull()
    expect(node.querySelector('.thinking')).not.toBeNull()
  })
})

describe('MessageItem 无正文的降级（插件特有）', () => {
  it('没有正文时：轨迹与思考默认摊开，正文位给 noAnswer 提示', async () => {
    // 跑了工具回合、最后一回合还在「想」但没出正文的助手消息：
    // answer 为空 → StepTimeline/ThinkingPanel 拿到 defaultOpen=true
    const steps = [step(0, '', '想A', [call('c1')]), step(1, '', '想B')]
    const node = await renderMessage(steps, '')

    const trace = node.querySelector('.assistant-body > .steps') as HTMLElement
    expect(trace).not.toBeNull()
    // defaultOpen（!streaming && 正文为空）→ 初始就是摊开的
    expect(trace.querySelector('.steps-list')).not.toBeNull()
    expect(node.querySelector('.assistant-body > .thinking .thinking-body')).not.toBeNull()

    const hint = node.querySelector('.assistant-body .field-hint')
    expect(hint).not.toBeNull()
    expect(hint?.textContent).toBe(tFor(resolveLang('auto'))('msg.noAnswer'))
  })

  it('流式中还没有正文时是打字点，不是 noAnswer', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <MessageItem
          message={message([step(0, '', '想A')], '')}
          variantIndex={1}
          variantTotal={1}
          streaming
          canRewrite={false}
        />,
      )
    })

    expect(container?.querySelector('[aria-label="generating"]')).not.toBeNull()
    expect(container?.querySelector('.assistant-body .field-hint')).toBeNull()
  })

  it('用户消息走气泡，不渲染 assistant-body', async () => {
    const node = await renderMessage([], '你好', 'user')
    expect(node.querySelector('.bubble-user')?.textContent).toBe('你好')
    expect(node.querySelector('.assistant-body')).toBeNull()
  })
})
