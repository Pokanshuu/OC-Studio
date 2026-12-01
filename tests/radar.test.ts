import { describe, expect, it } from 'vitest'
import {
  parseRadarValue,
  radarDimensionLabel,
  radarDimensionsOf,
  radarGeometry,
  radarScaleOf,
  radarSvgMarkup,
  radarValueIssue,
} from '@/lib/radar'
import { templateAcceptsParam, validateTemplateParams } from '@/lib/templates/params'
import type { TemplateComponent, TemplateDoc } from '@/lib/templates/types'

function component(params: TemplateComponent['params']): TemplateComponent {
  return { id: 'radar', enabled: true, params }
}

describe('雷达图模型', () => {
  it('维度：有序、去空、去重、封顶 8 个，并保留轴名', () => {
    expect(
      radarDimensionsOf(component({ dimensions: ['力量', ' ', '敏捷', '力量', '智力'] })),
    ).toEqual([{ field: '力量' }, { field: '敏捷' }, { field: '智力' }])
    expect(
      radarDimensionsOf(component({ dimensions: Array.from({ length: 12 }, (_, index) => `d${index}`) })),
    ).toHaveLength(8)
    // 老写法：逗号串也认
    expect(radarDimensionsOf(component({ dimensions: '力量,敏捷、智力' }))).toEqual([
      { field: '力量' },
      { field: '敏捷' },
      { field: '智力' },
    ])
    // 新写法：字段键与轴名分开
    expect(
      radarDimensionsOf(component({ dimensions: [{ field: '力量', label: '物理' }, { field: '敏捷' }] })),
    ).toEqual([{ field: '力量', label: '物理' }, { field: '敏捷' }])
  })

  it('轴名优先用维度 label，其次字段显示名，最后字段键', () => {
    expect(radarDimensionLabel({ field: '物理强度', label: '力量' }, '旧字段名')).toBe('力量')
    expect(radarDimensionLabel({ field: '物理强度' }, '旧字段名')).toBe('旧字段名')
    expect(radarDimensionLabel({ field: '物理强度', label: '  ' }, '')).toBe('物理强度')
  })

  it('刻度回落 10，非法值不炸', () => {
    expect(radarScaleOf(undefined)).toBe(10)
    expect(radarScaleOf(component({ scale: 0 }))).toBe(10)
    expect(radarScaleOf(component({ scale: '100' }))).toBe(100)
  })

  it('空值不是 0：解析与提示分开', () => {
    expect(parseRadarValue('')).toBeNull()
    expect(parseRadarValue('  ')).toBeNull()
    expect(parseRadarValue('0')).toBe(0)
    expect(parseRadarValue('12.5')).toBe(12.5)
    expect(parseRadarValue('180cm')).toBeNull()
    expect(radarValueIssue('', 10)).toBeNull()
    expect(radarValueIssue('abc', 10)).toBe('不是数字')
    expect(radarValueIssue('12', 10)).toBe('超出 0–10')
    expect(radarValueIssue('-1', 10)).toBe('小于 0')
  })

  it('几何：空值落圆心、越界计数、多边形可画', () => {
    const points = [
      { key: 'a', label: '力量', raw: '10', value: 10 },
      { key: 'b', label: '敏捷', raw: '5', value: 5 },
      { key: 'c', label: '智力', raw: '', value: null },
      { key: 'd', label: '感知', raw: '12', value: 12 },
    ]
    const geometry = radarGeometry(points, 10)
    expect(geometry.axes).toHaveLength(4)
    expect(geometry.axes[2]?.value).toBeNull()
    expect(geometry.axes[2]?.dataX).toBeCloseTo(geometry.centerX)
    expect(geometry.axes[2]?.dataY).toBeCloseTo(geometry.centerY)
    expect(geometry.filledCount).toBe(3)
    expect(geometry.missingCount).toBe(1)
    expect(geometry.overflowCount).toBe(1)
    expect(geometry.valuePolygon).not.toBeNull()
    expect(geometry.gridRings).toHaveLength(4)
    // 越界值按上限绘制，不会跑到圆外
    const distance = Math.hypot(geometry.axes[3]!.dataX - geometry.centerX, geometry.axes[3]!.dataY - geometry.centerY)
    expect(distance).toBeLessThanOrEqual(geometry.radius + 0.01)
  })

  it('静态站 SVG：转义标签，颜色走 currentColor', () => {
    const markup = radarSvgMarkup(
      [
        { key: 'a', label: '<A>', raw: '1', value: 1 },
        { key: 'b', label: 'B', raw: '2', value: 2 },
        { key: 'c', label: 'C', raw: '3', value: 3 },
      ],
      10,
    )
    expect(markup).toContain('&lt;A&gt;')
    expect(markup).not.toContain('<A>')
    expect(markup).toContain('currentColor')
  })

  it('参数契约：结构化维度可往返校验，旧字符串数组也放行', () => {
    const withStructured: TemplateDoc = {
      id: 'character',
      name: '角色',
      aliases: [],
      components: [
        {
          id: 'radar',
          enabled: true,
          params: { dimensions: [{ field: '力量', label: '物理' }] },
        },
      ],
    }
    expect(validateTemplateParams(withStructured)).toEqual([])
    const withLegacy: TemplateDoc = {
      ...withStructured,
      components: [{ id: 'radar', enabled: true, params: { dimensions: ['力量'] } }],
    }
    expect(validateTemplateParams(withLegacy)).toEqual([])
  })

  it('参数契约：角色可选、笔记可选、事件不可选', () => {
    expect(templateAcceptsParam('character', 'radar')).toBe(true)
    expect(templateAcceptsParam('event', 'radar')).toBe(false)
    const noteDoc: TemplateDoc = {
      id: 'custom-note',
      name: '笔记',
      aliases: [],
      components: [
        { id: 'radar', enabled: true },
        { id: 'body', enabled: true },
      ],
    }
    expect(templateAcceptsParam('custom-note', 'radar', noteDoc)).toBe(true)
  })
})
