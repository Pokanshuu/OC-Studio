import { describe, expect, it } from 'vitest'

import {
  DEFAULT_BUDGET,
  TOOL_BUDGETS,
  clipToolResult,
} from '@/plugins/agent/core/agent/budget'

/**
 * 工具结果的回放预算（插件特有模块，桌面版没有）。
 *
 * 工具输出会在主循环后面的**每一步**重放，成本是复利；裁一次省的是每轮的
 * 复利。UI 侧的 `call.result` 保留全文，只有回放给模型的那份被裁。
 */
describe('clipToolResult', () => {
  it('预算内（含空串）原样返回', () => {
    expect(clipToolResult('read_file', '')).toBe('')
    expect(clipToolResult('read_file', '短内容')).toBe('短内容')
    expect(clipToolResult('unknown_tool', 'x'.repeat(DEFAULT_BUDGET.max))).toHaveLength(
      DEFAULT_BUDGET.max,
    )
  })

  it('超预算做头截断，并附一行「怎么拿剩下的」提示', () => {
    const content = 'g'.repeat(6000)
    const clipped = clipToolResult('grep', content)

    expect(clipped.startsWith(content.slice(0, TOOL_BUDGETS.grep.max))).toBe(true)
    expect(clipped).toContain('已截断：只保留 5000 / 6000 字符')
    expect(clipped).toContain('缩小 pattern 或 include，或加 path。')
  })

  it('run_shell 头尾都保留（构建日志的结论在尾部）', () => {
    const content = `${'a'.repeat(2000)}${'b'.repeat(1000)}${'c'.repeat(2000)}`
    const clipped = clipToolResult('run_shell', content)

    expect(clipped.startsWith(content.slice(0, 2000))).toBe(true)
    expect(clipped.endsWith(content.slice(-2000))).toBe(true)
    expect(clipped).toContain('只保留 4000 / 5000')
    expect(clipped).toContain('把输出重定向到文件，再用 grep 取结论。')
  })

  it('未列入预算表的工具走默认预算', () => {
    const clipped = clipToolResult('custom_tool', 'y'.repeat(9000))

    expect(clipped.startsWith('y'.repeat(8000))).toBe(true)
    expect(clipped).toContain('只保留 8000 / 9000')
    expect(clipped).toContain('换个更窄的查询。')
  })
})
