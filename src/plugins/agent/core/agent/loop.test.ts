import { describe, expect, it } from 'vitest'

import type { ChatRequestBody, OutMessage } from '@/plugins/agent/core/chatRequest'
import type { StreamEvent } from '@/plugins/agent/core/sseParser'
import type { AgentStep, ToolCall, ToolResult } from '@/plugins/agent/core/types'
import {
  answerStepIndex,
  finalAnswer,
  finalReasoning,
  runAgentLoop,
  type AgentLoopDeps,
} from '@/plugins/agent/core/agent/loop'
import type { ToolSpec } from '@/plugins/agent/core/agent/tools'

/**
 * agent 主循环的控制流。
 *
 * Android 版没有等价实现（没有工具调用），所以这些用例按 `loop.ts` 的契约
 * 新写：每一步都靠注入的 `stream` / `approve` / `execute` 假实现驱动，
 * 不碰网络、窗口或文件系统。
 *
 * 自 Simple-Agent 回移（2026-12）。插件版与桌面版的控制流差异（见各
 * describe 块）都已按插件实现调整/新增断言：
 * - 防空转四件套：第 20 步强制收口、空正文 forcedRetry、同失败×2、只读×3 nudge；
 * - `resolveTool`：旧工具名解析到合并规格，审批跟着目标规格走；
 * - `clipToolResult`：回放给模型的工具结果按预算裁剪（`agent/budget.ts`）。
 * 插件默认 `maxSteps` 是 12、第 20 步强制收口，均以插件源码为准。
 */

// ── 公共夹具（所有 describe 共用）─────────────────────────

const TOOLS: ToolSpec[] = [
  {
    name: 'read_file',
    description: 'read',
    parameters: { type: 'object', properties: {} },
    requiresApproval: false,
    category: 'read',
  },
  {
    name: 'write_file',
    description: 'write',
    parameters: { type: 'object', properties: {} },
    requiresApproval: true,
    category: 'write',
  },
]

const ok = (content: string): ToolResult => ({ content, isError: false, durationMs: 1 })

const makeDeps = (overrides: Partial<AgentLoopDeps> = {}): AgentLoopDeps => ({
  history: [{ role: 'user', content: '你好' }],
  tools: TOOLS,
  maxSteps: 4,
  signal: new AbortController().signal,
  buildBody: (messages) => ({ model: 'test-model', messages, stream: true }),
  stream: async () => {},
  approve: async () => 'allow',
  execute: async () => ok('ok'),
  onStepStart: () => {},
  onDelta: () => {},
  onToolUpdate: () => {},
  ...overrides,
})

/** 一次 `stream` 调用播放一组事件；多次调用按 `turns` 顺序播放。 */
const scriptedStream = (turns: StreamEvent[][]): AgentLoopDeps['stream'] => {
  let turn = 0
  return async (_body, _signal, onEvent) => {
    const events = turns[turn] ?? []
    turn++
    for (const event of events) onEvent(event)
  }
}

const toolCallEvent = (index: number, id: string, name: string, args: string): StreamEvent => ({
  type: 'toolCalls',
  deltas: [{ index, id, name, argumentsDelta: args }],
})

const recordingBody = (bodies: ChatRequestBody[]): AgentLoopDeps['buildBody'] =>
  (messages, _tools) => {
    bodies.push({ model: 'test-model', messages: [...messages], stream: true })
    return { model: 'test-model', messages, stream: true }
  }

/** 只记录 messages 的 buildBody（断言注入口令时用）。 */
const recordingMessages = (bodies: OutMessage[][]): AgentLoopDeps['buildBody'] =>
  (messages) => {
    bodies.push([...messages])
    return { model: 'test-model', messages, stream: true }
  }

const systemNotes = (messages: OutMessage[], keyword: string) =>
  messages.filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes(keyword))

describe('runAgentLoop', () => {
  it('runs a single turn without tools and answers directly', async () => {
    const bodies: ChatRequestBody[] = []
    const steps: AgentStep[] = []

    const result = await runAgentLoop(
      makeDeps({
        buildBody: recordingBody(bodies),
        onStepStart: (step) => steps.push(step),
        stream: scriptedStream([
          [
            { type: 'reasoning', text: '想' },
            { type: 'content', text: '你好' },
            { type: 'usage', usage: { promptTokens: 10, completionTokens: 2 } },
            { type: 'done' },
          ],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].content).toBe('你好')
    expect(result.steps[0].reasoning).toBe('想')
    expect(result.steps[0].toolCalls).toEqual([])
    expect(result.steps[0].usage).toEqual({ promptTokens: 10, completionTokens: 2 })
    expect(steps).toHaveLength(1)
    expect(bodies).toHaveLength(1)
    expect(bodies[0].messages).toEqual([{ role: 'user', content: '你好' }])
    expect(finalAnswer(result.steps)).toBe('你好')
    expect(finalReasoning(result.steps)).toBe('想')
  })

  it('executes a tool call, feeds the result back and continues to the answer', async () => {
    const bodies: ChatRequestBody[] = []
    const executed: ToolCall[] = []

    const result = await runAgentLoop(
      makeDeps({
        buildBody: recordingBody(bodies),
        execute: async (call) => {
          executed.push(call)
          return ok('file body')
        },
        stream: scriptedStream([
          [
            toolCallEvent(0, 'call_1', 'read_file', '{"path"'),
            { type: 'toolCalls', deltas: [{ index: 0, argumentsDelta: ':"a.txt"}' }] },
            { type: 'done' },
          ],
          [{ type: 'content', text: '读到了' }, { type: 'done' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(result.steps).toHaveLength(2)
    // 分片拼装成完整参数
    expect(result.steps[0].toolCalls).toHaveLength(1)
    expect(result.steps[0].toolCalls[0]).toMatchObject({
      id: 'call_1',
      name: 'read_file',
      args: '{"path":"a.txt"}',
      status: 'done',
      result: { content: 'file body', isError: false },
    })
    expect(executed).toHaveLength(1)
    expect(finalAnswer(result.steps)).toBe('读到了')

    // 第二轮请求必须带上 assistant(tool_calls) + tool 结果这一对
    expect(bodies).toHaveLength(2)
    expect(bodies[1].messages).toEqual([
      { role: 'user', content: '你好' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'file body' },
    ])
  })

  it('turns a denied call into an error tool result and keeps going', async () => {
    let approvals = 0
    let executions = 0

    const result = await runAgentLoop(
      makeDeps({
        approve: async () => {
          approvals++
          return 'deny'
        },
        execute: async () => {
          executions++
          return ok('should not run')
        },
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'write_file', '{"path":"a.txt"}')],
          [{ type: 'content', text: '好的，不写。' }, { type: 'done' }],
        ]),
      }),
    )

    expect(approvals).toBe(1)
    expect(executions).toBe(0)
    expect(result.steps[0].toolCalls[0].status).toBe('denied')
    expect(result.steps[0].toolCalls[0].result?.isError).toBe(true)
    expect(result.steps[0].toolCalls[0].result?.content).toContain('The user denied this tool call')
    expect(finalAnswer(result.steps)).toBe('好的，不写。')
  })

  it('does not ask for approval when the tool does not require it', async () => {
    let approvals = 0

    const result = await runAgentLoop(
      makeDeps({
        approve: async () => {
          approvals++
          return 'deny'
        },
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{}')],
          [{ type: 'content', text: '好了' }],
        ]),
      }),
    )

    expect(approvals).toBe(0)
    expect(result.steps[0].toolCalls[0].status).toBe('done')
  })

  it('returns stopped when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()

    const result = await runAgentLoop(
      makeDeps({
        signal: controller.signal,
        stream: async () => {
          throw new Error('stream must not run after abort')
        },
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: true, exhausted: false })
    expect(result.steps).toEqual([])
  })

  it('keeps the partial turn and reports stopped when aborted mid-stream', async () => {
    const controller = new AbortController()

    const result = await runAgentLoop(
      makeDeps({
        signal: controller.signal,
        stream: async (_body, _signal, onEvent) => {
          onEvent({ type: 'content', text: '写了一半' })
          controller.abort()
          onEvent({ type: 'done' })
        },
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: true, exhausted: false })
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].content).toBe('写了一半')
    // 没有工具调用 → 这一轮不该被当成"答完"
    expect(finalAnswer(result.steps)).toBe('写了一半')
  })

  it('denies the remaining tool calls when the user stops during execution', async () => {
    const controller = new AbortController()

    const result = await runAgentLoop(
      makeDeps({
        signal: controller.signal,
        execute: async () => {
          controller.abort()
          return ok('done before stop')
        },
        stream: scriptedStream([
          [
            toolCallEvent(0, 'call_1', 'read_file', '{}'),
            toolCallEvent(1, 'call_2', 'read_file', '{}'),
          ],
          // 循环在下一轮开头就发现 aborted，第二次 stream 不会被调用
          [{ type: 'content', text: '不该到这里' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: true, exhausted: false })
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].toolCalls[0].status).toBe('done')
    expect(result.steps[0].toolCalls[1].status).toBe('denied')
    expect(result.steps[0].toolCalls[1].result).toEqual({
      content: 'Run stopped by the user.',
      isError: true,
      durationMs: 0,
    })
  })

  it('reports exhausted when maxSteps runs out while tools keep being requested', async () => {
    const result = await runAgentLoop(
      makeDeps({
        maxSteps: 2,
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{}')],
          [toolCallEvent(0, 'call_2', 'read_file', '{}')],
          [{ type: 'content', text: '永不执行' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: true })
    expect(result.steps).toHaveLength(2)
    expect(result.steps.map((step) => step.toolCalls[0].id)).toEqual(['call_1', 'call_2'])
  })

  it('propagates a stream error event and stops the run', async () => {
    const result = await runAgentLoop(
      makeDeps({
        stream: scriptedStream([
          [
            { type: 'content', text: '半句' },
            { type: 'error', message: 'Rate limit reached' },
          ],
          [{ type: 'content', text: '不该继续' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: 'Rate limit reached', stopped: false, exhausted: false })
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].content).toBe('半句')
    expect(finalAnswer(result.steps)).toBe('半句')
  })

  it('converts a thrown exec error into an error tool result', async () => {
    const result = await runAgentLoop(
      makeDeps({
        execute: async () => {
          throw new Error('permission denied')
        },
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{}')],
          [{ type: 'content', text: '读不了。' }],
        ]),
      }),
    )

    expect(result.steps[0].toolCalls[0].status).toBe('error')
    expect(result.steps[0].toolCalls[0].result).toEqual({
      content: 'permission denied',
      isError: true,
      durationMs: 0,
    })
    expect(finalAnswer(result.steps)).toBe('读不了。')
  })
})

describe('防空转守卫（插件特有）', () => {
  it('第 20 步强制收口：请求末尾注入口令，且这一轮不再传工具', async () => {
    const bodies: Array<{ messages: OutMessage[]; tools: ToolSpec[] }> = []
    const turns: StreamEvent[][] = Array.from({ length: 20 }, (_v, i) => [
      toolCallEvent(0, `call_${i}`, 'read_file', '{}'),
    ])
    turns.push([{ type: 'content', text: '最终结论' }, { type: 'done' }])

    const result = await runAgentLoop(
      makeDeps({
        maxSteps: 25,
        buildBody: (messages, tools) => {
          bodies.push({ messages: [...messages], tools: [...tools] })
          return { model: 'test-model', messages, stream: true }
        },
        stream: scriptedStream(turns),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(result.steps).toHaveLength(21)
    expect(finalAnswer(result.steps)).toBe('最终结论')

    // 收口那一轮（第 21 次请求）：口令插在消息末尾，工具清空
    const forced = bodies[20]
    expect(forced.messages[forced.messages.length - 1]).toEqual({
      role: 'user',
      content: '（系统）工具调用已经够了：停止调用工具，直接用文字给出结论。',
    })
    expect(forced.tools).toEqual([])
    // 之前的轮次照常给工具，也没有口令
    expect(bodies[19].tools).toHaveLength(2)
    expect(
      bodies[19].messages.some(
        (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('工具调用已经够了'),
      ),
    ).toBe(false)
  })

  it('空正文的一轮：注入「请给出正文」重试，第二轮补上正文', async () => {
    const bodies: OutMessage[][] = []

    const result = await runAgentLoop(
      makeDeps({
        buildBody: recordingMessages(bodies),
        stream: scriptedStream([
          [{ type: 'reasoning', text: '只想了没说' }],
          [{ type: 'content', text: '这次有正文了' }, { type: 'done' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(result.steps).toHaveLength(2)
    expect(finalAnswer(result.steps)).toBe('这次有正文了')
    expect(bodies[0]).toEqual([{ role: 'user', content: '你好' }])
    expect(bodies[1][bodies[1].length - 1]).toEqual({
      role: 'user',
      content: '（系统）你上一轮没有输出正文。请直接用文字给出最终答复。',
    })
  })

  it('重试之后还是空正文就停止，不会一直空转', async () => {
    const bodies: OutMessage[][] = []

    const result = await runAgentLoop(
      makeDeps({
        maxSteps: 6,
        buildBody: recordingMessages(bodies),
        stream: scriptedStream([
          [{ type: 'reasoning', text: '想A' }],
          [{ type: 'reasoning', text: '想B' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(result.steps).toHaveLength(2)
    expect(finalAnswer(result.steps)).toBe('')
    // 只重试一次：不会有第三次请求
    expect(bodies).toHaveLength(2)
  })

  it('同一个调用失败两次后注入「换个办法」的口令，错误原文保留', async () => {
    const bodies: OutMessage[][] = []
    const boom: ToolResult = { content: 'boom', isError: true, durationMs: 1 }

    const result = await runAgentLoop(
      makeDeps({
        buildBody: recordingMessages(bodies),
        execute: async () => boom,
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{}')],
          [toolCallEvent(0, 'call_2', 'read_file', '{}')],
          [{ type: 'content', text: '换个方式处理。' }, { type: 'done' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(result.steps[0].toolCalls[0].result?.content).toBe('boom')
    expect(result.steps[0].toolCalls[0].status).toBe('error')
    // 第一次失败后不注入
    expect(systemNotes(bodies[1], '同一个调用已经失败两次')).toHaveLength(0)
    // 第二次失败后注入一次
    expect(systemNotes(bodies[2], '同一个调用已经失败两次')).toHaveLength(1)
  })

  it('不同参数的失败不合并计数', async () => {
    const bodies: OutMessage[][] = []
    const boom: ToolResult = { content: 'boom', isError: true, durationMs: 1 }

    const result = await runAgentLoop(
      makeDeps({
        buildBody: recordingMessages(bodies),
        execute: async () => boom,
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{"a":1}')],
          [toolCallEvent(0, 'call_2', 'read_file', '{"a":2}')],
          [{ type: 'content', text: '好。' }, { type: 'done' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    expect(systemNotes(bodies[2], '同一个调用已经失败两次')).toHaveLength(0)
  })

  it('连续 3 轮只读注入一次「动手」nudge；写操作把计数清零', async () => {
    const bodies: OutMessage[][] = []

    const result = await runAgentLoop(
      makeDeps({
        maxSteps: 7,
        buildBody: recordingMessages(bodies),
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{}')],
          [toolCallEvent(0, 'call_2', 'write_file', '{}')],
          [toolCallEvent(0, 'call_3', 'read_file', '{}')],
          [toolCallEvent(0, 'call_4', 'read_file', '{}')],
          [toolCallEvent(0, 'call_5', 'read_file', '{}')],
          [toolCallEvent(0, 'call_6', 'read_file', '{}')],
          [{ type: 'content', text: '动手改完了。' }, { type: 'done' }],
        ]),
      }),
    )

    expect(result).toMatchObject({ error: null, stopped: false, exhausted: false })
    // 第 2 轮是写操作 → 计数清零；第 5 轮只读才重新凑满 3
    expect(systemNotes(bodies[4], '只读调用已经连续 3 轮')).toHaveLength(0)
    expect(systemNotes(bodies[5], '只读调用已经连续 3 轮')).toHaveLength(1)
    // nudge 只发一次：之后继续只读也不会再来一条
    expect(systemNotes(bodies[6], '只读调用已经连续 3 轮')).toHaveLength(1)
  })
})

describe('resolveTool（插件特有）', () => {
  it('旧工具名经 resolveTool 解析到合并规格，照样要走审批', async () => {
    let approvals = 0
    let executions = 0

    const result = await runAgentLoop(
      makeDeps({
        approve: async () => {
          approvals++
          return 'allow'
        },
        execute: async (call) => {
          executions++
          return ok(`ran ${call.name}`)
        },
        resolveTool: (name) => (name === 'legacy_write' ? TOOLS[1] : TOOLS.find((t) => t.name === name)),
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'legacy_write', '{}')],
          [{ type: 'content', text: '写好了。' }, { type: 'done' }],
        ]),
      }),
    )

    expect(approvals).toBe(1)
    expect(executions).toBe(1)
    expect(result.steps[0].toolCalls[0].status).toBe('done')
  })

  it('没有 resolveTool 时按 deps.tools 找；找不到就不再审批', async () => {
    let approvals = 0
    let executions = 0

    const result = await runAgentLoop(
      makeDeps({
        approve: async () => {
          approvals++
          return 'allow'
        },
        execute: async (call) => {
          executions++
          return ok(`ran ${call.name}`)
        },
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'legacy_write', '{}')],
          [{ type: 'content', text: '好了。' }, { type: 'done' }],
        ]),
      }),
    )

    expect(approvals).toBe(0)
    expect(executions).toBe(1)
    expect(result.steps[0].toolCalls[0].status).toBe('done')
  })
})

describe('预算裁剪（插件特有）', () => {
  it('工具结果回放按预算裁剪，UI 侧保留全文', async () => {
    const bodies: OutMessage[][] = []
    const full = 'A'.repeat(9000)

    const result = await runAgentLoop(
      makeDeps({
        buildBody: recordingMessages(bodies),
        execute: async () => ({ content: full, isError: false, durationMs: 1 }),
        stream: scriptedStream([
          [toolCallEvent(0, 'call_1', 'read_file', '{}')],
          [{ type: 'content', text: '读完了。' }, { type: 'done' }],
        ]),
      }),
    )

    const replayed = bodies[1].find((m) => m.role === 'tool')
    expect(replayed?.content).toContain('已截断')
    expect(replayed?.content).toContain('只保留 8000 / 9000 字符')
    expect((replayed?.content as string).length).toBeLessThan(9000)
    // UI 侧（call.result）是全文
    expect(result.steps[0].toolCalls[0].result?.content).toBe(full)
  })
})

describe('answerStepIndex', () => {
  const call = (): AgentStep => ({
    index: 0,
    content: '我先跑一遍测试',
    reasoning: '',
    toolCalls: [
      {
        id: 'c1',
        name: 'run_shell',
        args: '{}',
        status: 'done',
        result: { content: 'ok', isError: false, durationMs: 1 },
      },
    ],
  })
  const answer = (index: number, content: string): AgentStep => ({
    index,
    content,
    reasoning: '',
    toolCalls: [],
  })

  it('带工具调用的回合不是答案，正文归时间线', () => {
    expect(answerStepIndex([call()])).toBe(-1)
    expect(finalAnswer([call()])).toBe('')
  })

  it('答案取最后一个「有文字且无工具调用」的回合', () => {
    const steps = [call(), answer(1, '16 项测试全部通过。'), call(), answer(3, '继续写渲染层。')]
    expect(answerStepIndex(steps)).toBe(3)
    expect(finalAnswer(steps)).toBe('继续写渲染层。')
  })

  it('末尾是工具调用时，答案仍取之前的纯文本回合', () => {
    const steps = [call(), answer(1, '全部通过'), call()]
    expect(answerStepIndex(steps)).toBe(1)
    expect(finalAnswer(steps)).toBe('全部通过')
  })
})

describe('finalAnswer', () => {
  const step = (content: string, reasoning = ''): AgentStep => ({
    index: 0,
    content,
    reasoning,
    toolCalls: [],
  })

  it('returns the last turn that produced text', () => {
    expect(finalAnswer([step('第一版'), step('  '), step('最终答案')])).toBe('最终答案')
  })

  it('returns an empty string when no turn produced text', () => {
    expect(finalAnswer([step(''), step('   ')])).toBe('')
    expect(finalAnswer([])).toBe('')
  })
})

describe('finalReasoning', () => {
  const step = (content: string, reasoning = ''): AgentStep => ({
    index: 0,
    content,
    reasoning,
    toolCalls: [],
  })

  it('returns the reasoning of the last turn that had any', () => {
    expect(finalReasoning([step('', '第一次思考'), step('答', '第二次思考'), step('答2', '  ')])).toBe(
      '第二次思考',
    )
  })

  it('returns an empty string when no turn reasoned', () => {
    expect(finalReasoning([step('答')])).toBe('')
    expect(finalReasoning([])).toBe('')
  })
})
