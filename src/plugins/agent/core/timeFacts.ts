/**
 * 时间感知（对齐 Simple Chat docs/43）。
 *
 * 尾部注记：时间信息放在请求尾部（紧邻最新 user），不进系统提示词——
 * 前缀缓存从第一个 token 匹配，放进 system 会让每轮/跨天全量 prefill；
 * 放尾部只失效「上一轮 user 之后」的 1–3k。同轮内时间冻结（复用第一份）。
 *
 * 纯函数，不读全局设置；`cjk` 由调用方按界面语言传入。
 */

export interface TimeFacts {
  /** 本轮时刻。 */
  now: Date
  /** IANA 时区 id；取不到时 'UTC'。 */
  timeZone: string
  /** `UTC+08:00` 形式的偏移，DST 自动正确。 */
  utcOffset: string
  /** 本轮发送前最后一条已完成消息的 epoch ms；不可信/没有时为 null。 */
  previousMessageAt: number | null
  /** 会话 createdAt；不可信时为 null。 */
  conversationStartedAt: number | null
}

/** 时间戳晚于 now + 5 分钟视为不可信（时钟回拨 / 导入异常）。 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000
/** 会话开始跨度 ≥ 2 天才写「本会话开始于」，避免每轮多一句废话。 */
const SESSION_SPAN_MIN_MS = 2 * 24 * 60 * 60 * 1000

const ZH_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
const EN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function resolveTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function formatUtcOffset(date: Date): string {
  const totalMinutes = -date.getTimezoneOffset()
  const sign = totalMinutes < 0 ? '-' : '+'
  const abs = Math.abs(totalMinutes)
  const hours = String(Math.floor(abs / 60)).padStart(2, '0')
  const minutes = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${hours}:${minutes}`
}

/** `2026-11-29` 形式的本地日期（系统时区，零填充）。 */
function formatLocalDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** `14:32` 形式的本地时刻，固定 24 小时制零填充，不跟随设备 12/24 设置。 */
function formatLocalTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0')
  const m = String(date.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

/** 单位短语（不带「前」/「ago」）；不可信或负数返回 null。 */
export function relativeTimeUnit(elapsedMs: number, cjk: boolean): string | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null
  const round = (value: number) => Math.max(1, Math.round(value))
  if (elapsedMs < 60_000) return cjk ? '刚刚' : 'just now'
  if (elapsedMs < 55 * 60_000) {
    const n = round(elapsedMs / 60_000)
    return cjk ? `约 ${n} 分钟` : `about ${n} minute${n === 1 ? '' : 's'}`
  }
  if (elapsedMs < 24 * 60 * 60_000) {
    const n = round(elapsedMs / (60 * 60_000))
    return cjk ? `约 ${n} 小时` : `about ${n} hour${n === 1 ? '' : 's'}`
  }
  if (elapsedMs < 48 * 60 * 60_000) return cjk ? '约 1 天' : 'about 1 day'
  if (elapsedMs < 30 * 24 * 60 * 60_000) {
    const n = round(elapsedMs / (24 * 60 * 60_000))
    return cjk ? `约 ${n} 天` : `about ${n} day${n === 1 ? '' : 's'}`
  }
  if (elapsedMs < 365 * 24 * 60 * 60_000) {
    const n = round(elapsedMs / (30 * 24 * 60 * 60_000))
    return cjk ? `约 ${n} 个月` : `about ${n} month${n === 1 ? '' : 's'}`
  }
  const n = round(elapsedMs / (365 * 24 * 60 * 60_000))
  return cjk ? `约 ${n} 年` : `about ${n} year${n === 1 ? '' : 's'}`
}

/** 时间戳是否可用于相对间隔计算：非 0、不超过 now + 5 分钟。 */
function isTrustworthy(at: number | null, now: Date): at is number {
  if (at == null || !Number.isFinite(at) || at <= 0) return false
  return at <= now.getTime() + FUTURE_TOLERANCE_MS
}

/**
 * 每轮现算一次；同轮 Agent loop 内复用同一份（时间冻结，见 docs/43 §53.6）。
 * 后台请求（标题 / 压缩）不调用本函数。
 */
export function collectTimeFacts(
  previousMessageAt: number | null,
  conversationStartedAt: number | null,
  now: Date = new Date(),
): TimeFacts {
  return {
    now,
    timeZone: resolveTimeZone(),
    utcOffset: formatUtcOffset(now),
    previousMessageAt: isTrustworthy(previousMessageAt, now) ? previousMessageAt : null,
    conversationStartedAt: isTrustworthy(conversationStartedAt, now) ? conversationStartedAt : null,
  }
}

/**
 * 组装尾部注记。关闭时间感知或无可写内容时返回空串，
 * 调用方对空串**不插入任何消息**，保证「关闭 = 请求逐字节一致」。
 */
export function buildTimeContextNote(facts: TimeFacts, cjk: boolean): string {
  const date = formatLocalDate(facts.now)
  const weekday = (cjk ? ZH_WEEKDAYS : EN_WEEKDAYS)[facts.now.getDay()]
  const time = formatLocalTime(facts.now)

  const lines: string[] = []
  if (cjk) {
    lines.push(
      `[时间上下文] ${date} ${weekday} ${time}（${facts.timeZone}，${facts.utcOffset}）；`,
    )
  } else {
    lines.push(
      `[Time context] ${date} ${weekday} ${time} (${facts.timeZone}, ${facts.utcOffset});`,
    )
  }

  const segments: string[] = []
  if (facts.previousMessageAt != null) {
    const unit = relativeTimeUnit(facts.now.getTime() - facts.previousMessageAt, cjk)
    if (unit != null) {
      if (unit === (cjk ? '刚刚' : 'just now')) {
        segments.push(cjk ? '距上一条消息刚刚' : 'the previous message just arrived')
      } else {
        segments.push(cjk ? `距上一条消息${unit}` : `${unit} since the previous message`)
      }
    }
  }
  if (facts.conversationStartedAt != null) {
    const span = facts.now.getTime() - facts.conversationStartedAt
    if (span >= SESSION_SPAN_MIN_MS) {
      const unit = relativeTimeUnit(span, cjk)
      if (unit != null) {
        const started = formatLocalDate(new Date(facts.conversationStartedAt))
        segments.push(
          cjk
            ? `本会话开始于 ${started}（${unit}前）`
            : `this conversation started on ${started} (${unit} ago)`,
        )
      }
    }
  }
  if (segments.length > 0) {
    lines.push(segments.join(cjk ? '；' : '; ') + (cjk ? '。' : '.'))
  }
  lines.push(
    cjk
      ? '以上时间由设备时钟生成，优先于对话中其他时间说法。'
      : 'Generated from the device clock; it takes precedence over other times mentioned in the conversation.',
  )
  return lines.join('\n')
}
