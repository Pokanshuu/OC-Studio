import { describe, expect, it } from 'vitest'

import { buildCapabilityNote } from '@/plugins/agent/core/agent/prompt'

/**
 * 能力快照注记（docs/35 §6）：状态由系统生成、覆盖历史发言。
 * 这层错了的表现是「模型上一轮说过没有某能力，开关打开后它还继续否认」，
 * 界面上几乎无法定位，所以把关键语义钉死。
 */
describe('buildCapabilityNote', () => {
  it('列出可用与禁用工具（中文）', () => {
    const note = buildCapabilityNote(['read_file', 'web_search'], ['run_shell', 'write_file'], 'zh')
    expect(note).toContain('[工具状态]')
    expect(note).toContain('read_file, web_search')
    expect(note).toContain('run_shell, write_file')
    expect(note).toContain('覆盖历史消息里的任何能力说法')
  })

  it('英文版声明覆盖历史发言', () => {
    const note = buildCapabilityNote(['read_file'], ['run_shell'], 'en')
    expect(note).toContain('[Tool status]')
    expect(note).toContain('read_file')
    expect(note).toContain('overrides any capability claims')
  })

  it('空列表用占位符，不产出空段', () => {
    const note = buildCapabilityNote([], ['run_shell'], 'zh')
    expect(note).toContain('本轮可用工具：—')
    const none = buildCapabilityNote(['read_file'], [], 'zh')
    expect(none).toContain('本轮不可用：—')
  })

  it('全部禁用时明确说出本轮没有工具', () => {
    const note = buildCapabilityNote([], ['read_file', 'run_shell'], 'zh')
    expect(note).toContain('本轮可用工具：—')
    expect(note).toContain('read_file, run_shell')
  })
})
