/**
 * 雷达图（模板组件 `radar`）的纯数据模型与几何。
 *
 * 只做三件事：从组件参数读维度、把自建字段的字符串解析成数值、算 SVG 几何。
 * 不 import React / Dexie —— 编辑器、静态站导出与海报导出共用同一份，
 * 避免「界面一套轴、导出另一套轴」。
 */
import type { RadarDimensionSpec, TemplateComponent } from './templates/types'

export type RadarView = 'chart' | 'table'

export const RADAR_DEFAULT_SCALE = 10
export const RADAR_MAX_DIMENSIONS = 8
export const RADAR_MIN_DIMENSIONS = 3

/** 轴名长度上限（模板参数校验与读取侧共用同一个数） */
export const RADAR_MAX_LABEL = 24

/** 一条维度配置 → 轴名。老数据里有 `field`（当初绑的字段键），新数据只有 `label`。 */
function axisNameOf(item: unknown): string {
  if (typeof item === 'string') return item.trim().slice(0, RADAR_MAX_LABEL)
  if (item === null || typeof item !== 'object') return ''
  const record = item as { field?: unknown; label?: unknown }
  const label = typeof record.label === 'string' ? record.label.trim() : ''
  if (label !== '') return label.slice(0, RADAR_MAX_LABEL)
  return typeof record.field === 'string' ? record.field.trim().slice(0, RADAR_MAX_LABEL) : ''
}

/**
 * 组件参数里的维度（有序、去空、去重、封顶 8 个）。
 *
 * **轴名就是一切**：它既是图上显示的标签，也是数值的落盘键
 * （frontmatter 里 `力量: 8`）。不再绑字段表 / 基本信息组件 —— 用雷达图
 * 不需要先建数字字段，值是雷达图自己的。
 *
 * 兼容老形态：`['力量', '敏捷']`、`[{ field: 'physical', label: '力量' }]`
 * 都归一化成 `[{ label }]`（`label` 空时回落到 `field`）。
 */
export function radarDimensionsOf(component: TemplateComponent | undefined): RadarDimensionSpec[] {
  const raw = component?.params?.dimensions
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,，、]/)
      : []
  const out: RadarDimensionSpec[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const label = axisNameOf(item)
    if (label === '' || seen.has(label)) continue
    seen.add(label)
    out.push({ label })
    if (out.length >= RADAR_MAX_DIMENSIONS) break
  }
  return out
}

/** 统一刻度上限；参数写坏 / 小于 1 时回到 10 */
export function radarScaleOf(component: TemplateComponent | undefined): number {
  const raw = component?.params?.scale
  const value = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(value) && value >= 1 ? Math.round(value) : RADAR_DEFAULT_SCALE
}

export function radarViewOf(component: TemplateComponent | undefined): RadarView {
  return component?.params?.view === 'table' ? 'table' : 'chart'
}

export function radarShowTitleOf(component: TemplateComponent | undefined): boolean {
  return component?.params?.title !== false
}

/**
 * 自建字段的字符串 → 数字。
 *
 * 空串 / 只有空白 = **空值**（不是 0）；带单位的 `180cm` 不算数字 —— 宁可让用户
 * 在表格里看见「不是数字」，也不要猜一个值画上去。
 */
export function parseRadarValue(raw: string | undefined): number | null {
  const text = (raw ?? '').trim()
  if (text === '') return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

/** 表格里的即时提示：非数字 / 越界分别返回一句话，合法返回 null */
export function radarValueIssue(raw: string | undefined, max: number): string | null {
  const text = (raw ?? '').trim()
  if (text === '') return null
  const value = Number(text)
  if (!Number.isFinite(value)) return '不是数字'
  if (value < 0) return '小于 0'
  if (value > max) return `超出 0–${max}`
  return null
}

export interface RadarDatum {
  /** 轴名（同时是这条数值的落盘键） */
  key: string
  /** 轴上显示的名字 */
  label: string
  /** 原始文本（表格编辑用） */
  raw: string
  /** 解析后的数值；空值 / 非数字为 null */
  value: number | null
}

export interface RadarGeometryAxis {
  label: string
  value: number | null
  /** 轴端点（满刻度） */
  x: number
  y: number
  /** 数据点（空值落在圆心） */
  dataX: number
  dataY: number
  /** 轴标签位置 */
  labelX: number
  labelY: number
  textAnchor: 'start' | 'middle' | 'end'
}

export interface RadarGeometry {
  size: number
  centerX: number
  centerY: number
  radius: number
  axes: RadarGeometryAxis[]
  /** 由外到内 4 圈网格的多边形 points */
  gridRings: string[]
  /** 数据多边形 points；没有可画的值时为 null */
  valuePolygon: string | null
  filledCount: number
  missingCount: number
  overflowCount: number
}

function polar(centerX: number, centerY: number, radius: number, angle: number): { x: number; y: number } {
  return { x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius }
}

function polygonPoints(
  count: number,
  centerX: number,
  centerY: number,
  radius: number,
  startAngle = -Math.PI / 2,
): string {
  const points: string[] = []
  for (let index = 0; index < count; index += 1) {
    const angle = startAngle + (Math.PI * 2 * index) / count
    const point = polar(centerX, centerY, radius, angle)
    points.push(`${point.x.toFixed(2)},${point.y.toFixed(2)}`)
  }
  return points.join(' ')
}

/**
 * 计算一张雷达图的全部坐标。
 *
 * 尺寸用 320×320 的 viewBox：编辑器 / 海报 / 静态站都按比例缩放，
 * 几何只算一次，三处不会各画一套。
 */
export function radarGeometry(points: RadarDatum[], max: number, size = 320): RadarGeometry {
  const centerX = size / 2
  const centerY = size / 2
  const radius = size * 0.33
  const labelRadius = radius + size * 0.075
  const scale = max > 0 ? max : RADAR_DEFAULT_SCALE
  const count = Math.max(1, points.length)
  const startAngle = -Math.PI / 2
  let filledCount = 0
  let missingCount = 0
  let overflowCount = 0
  const dataPoints: string[] = []

  const axes = points.map<RadarGeometryAxis>((datum, index) => {
    const angle = startAngle + (Math.PI * 2 * index) / count
    const end = polar(centerX, centerY, radius, angle)
    const label = polar(centerX, centerY, labelRadius, angle)
    let value = datum.value
    if (value === null) {
      missingCount += 1
    } else {
      filledCount += 1
      if (value > scale) overflowCount += 1
      value = Math.min(scale, Math.max(0, value))
    }
    const ratio = value === null ? 0 : value / scale
    const data = polar(centerX, centerY, radius * ratio, angle)
    dataPoints.push(`${data.x.toFixed(2)},${data.y.toFixed(2)}`)
    return {
      label: datum.label,
      value: datum.value,
      x: end.x,
      y: end.y,
      dataX: data.x,
      dataY: data.y,
      labelX: label.x,
      labelY: label.y,
      textAnchor: label.x < centerX - 2 ? 'end' : label.x > centerX + 2 ? 'start' : 'middle',
    }
  })

  const gridRings = [1, 0.75, 0.5, 0.25].map((ratio) =>
    polygonPoints(count, centerX, centerY, radius * ratio),
  )

  return {
    size,
    centerX,
    centerY,
    radius,
    axes,
    gridRings,
    valuePolygon: filledCount > 0 ? dataPoints.join(' ') : null,
    filledCount,
    missingCount,
    overflowCount,
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 静态站用的 SVG 字符串（单文件导出不能依赖 React 组件）。
 * 颜色统一走 `currentColor`：站点 CSS 给容器定墨色，亮暗主题自动跟着变。
 */
export function radarSvgMarkup(points: RadarDatum[], max: number, size = 320): string {
  const geometry = radarGeometry(points, max, size)
  const labelSize = Math.max(9, Math.round(size * 0.038))
  const valueMarkup =
    geometry.valuePolygon === null
      ? ''
      : `<polygon points="${geometry.valuePolygon}" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>`
  const dotMarkup = geometry.axes
    .filter((axis) => axis.value !== null)
    .map(
      (axis) =>
        `<circle cx="${axis.dataX.toFixed(2)}" cy="${axis.dataY.toFixed(2)}" r="2.4" fill="currentColor"/>`,
    )
    .join('')
  const labelMarkup = geometry.axes
    .map(
      (axis) =>
        `<text x="${axis.labelX.toFixed(2)}" y="${axis.labelY.toFixed(2)}" text-anchor="${axis.textAnchor}" dominant-baseline="middle" font-size="${labelSize}" fill="currentColor" fill-opacity="0.72">${escapeXml(axis.label)}</text>`,
    )
    .join('')
  const gridMarkup = geometry.gridRings
    .map(
      (ring) =>
        `<polygon points="${ring}" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="1"/>`,
    )
    .join('')
  const spokeMarkup = geometry.axes
    .map(
      (axis) =>
        `<line x1="${geometry.centerX}" y1="${geometry.centerY}" x2="${axis.x.toFixed(2)}" y2="${axis.y.toFixed(2)}" stroke="currentColor" stroke-opacity="0.16" stroke-width="1"/>`,
    )
    .join('')

  return `<svg class="radar-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeXml(points.map((point) => point.label).join('、'))}">${gridMarkup}${spokeMarkup}${valueMarkup}${dotMarkup}${labelMarkup}</svg>`
}
