import { describe, expect, it } from 'vitest'
import { buildTimeContextNote, collectTimeFacts, relativeTimeUnit } from '@/plugins/agent/core/timeFacts'

const BASE = new Date('2026-11-29T14:32:00') // 本地时间；星期日
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function facts(overrides: {
  previousMessageAt?: number | null
  conversationStartedAt?: number | null
  now?: Date
} = {}) {
  return collectTimeFacts(
    overrides.previousMessageAt ?? null,
    overrides.conversationStartedAt ?? null,
    overrides.now ?? BASE,
  )
}

describe('relativeTimeUnit', () => {
  it('小于 60 秒归「刚刚」', () => {
    expect(relativeTimeUnit(30_000, true)).toBe('刚刚')
    expect(relativeTimeUnit(30_000, false)).toBe('just now')
  })

  it('分钟档四舍五入、最小 1', () => {
    expect(relativeTimeUnit(60_000, true)).toBe('约 1 分钟')
    expect(relativeTimeUnit(90_000, true)).toBe('约 2 分钟')
    expect(relativeTimeUnit(3 * MIN, false)).toBe('about 3 minutes')
  })

  it('55 分钟提前进位到小时', () => {
    expect(relativeTimeUnit(54 * MIN, true)).toBe('约 54 分钟')
    expect(relativeTimeUnit(55 * MIN, true)).toBe('约 1 小时')
  })

  it('24 小时固定约 1 天，48 小时起按天', () => {
    expect(relativeTimeUnit(23 * HOUR, true)).toBe('约 23 小时')
    expect(relativeTimeUnit(24 * HOUR, true)).toBe('约 1 天')
    expect(relativeTimeUnit(47 * HOUR, true)).toBe('约 1 天')
    expect(relativeTimeUnit(48 * HOUR, true)).toBe('约 2 天')
    expect(relativeTimeUnit(3 * DAY, false)).toBe('about 3 days')
  })

  it('30 天 / 365 天折算月与年', () => {
    expect(relativeTimeUnit(29 * DAY, true)).toBe('约 29 天')
    expect(relativeTimeUnit(30 * DAY, true)).toBe('约 1 个月')
    expect(relativeTimeUnit(60 * DAY, true)).toBe('约 2 个月')
    expect(relativeTimeUnit(364 * DAY, true)).toBe('约 12 个月')
    expect(relativeTimeUnit(365 * DAY, true)).toBe('约 1 年')
    expect(relativeTimeUnit(730 * DAY, false)).toBe('about 2 years')
  })

  it('负数与非法值返回 null', () => {
    expect(relativeTimeUnit(-1, true)).toBeNull()
    expect(relativeTimeUnit(Number.NaN, true)).toBeNull()
    expect(relativeTimeUnit(Number.POSITIVE_INFINITY, true)).toBeNull()
  })
})

describe('collectTimeFacts', () => {
  it('时间戳为 0 / null / 负数不可信', () => {
    const f = facts({ previousMessageAt: 0 })
    expect(f.previousMessageAt).toBeNull()
    expect(collectTimeFacts(null, -5, BASE).conversationStartedAt).toBeNull()
  })

  it('晚于 now + 5 分钟不可信', () => {
    const future = BASE.getTime() + 6 * MIN
    expect(facts({ previousMessageAt: future }).previousMessageAt).toBeNull()
    const tolerated = BASE.getTime() + 4 * MIN
    expect(facts({ previousMessageAt: tolerated }).previousMessageAt).toBe(tolerated)
  })
})

describe('buildTimeContextNote', () => {
  it('中文完整版：日期、星期、时刻、时区、间隔、会话开始、权威声明', () => {
    const note = buildTimeContextNote(
      facts({
        previousMessageAt: BASE.getTime() - 3 * MIN,
        conversationStartedAt: BASE.getTime() - 8 * DAY,
      }),
      true,
    )
    expect(note).toContain('[时间上下文] 2026-11-29 星期日 14:32')
    expect(note).toContain('距上一条消息约 3 分钟')
    expect(note).toContain('本会话开始于 2026-11-21（约 8 天前）')
    expect(note).toContain('优先于对话中其他时间说法')
  })

  it('英文版', () => {
    const note = buildTimeContextNote(facts({ previousMessageAt: BASE.getTime() - 3 * MIN }), false)
    expect(note).toContain('[Time context] 2026-11-29 Sunday 14:32')
    expect(note).toContain('about 3 minutes since the previous message')
    expect(note).toContain('takes precedence over other times')
  })

  it('没有上一条消息时省略间隔句', () => {
    const note = buildTimeContextNote(facts(), true)
    expect(note).not.toContain('距上一条消息')
  })

  it('会话开始不足 2 天时省略', () => {
    const note = buildTimeContextNote(
      facts({ conversationStartedAt: BASE.getTime() - 1 * DAY }),
      true,
    )
    expect(note).not.toContain('本会话开始于')
  })

  it('不足 60 秒的间隔措辞', () => {
    const note = buildTimeContextNote(facts({ previousMessageAt: BASE.getTime() - 30_000 }), true)
    expect(note).toContain('距上一条消息刚刚')
  })
})
