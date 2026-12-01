import { describe, expect, it } from 'vitest'
import {
  parseRadarValue,
  radarDimensionsOf,
  radarGeometry,
  radarScaleOf,
  radarSvgMarkup,
  radarValueIssue,
} from '@/lib/radar'
import { templateAcceptsParam, validateTemplateParams } from '@/lib/templates/params'
import { collectRadarAxisKeys } from '@/lib/templates/fields'
import type { TemplateComponent, TemplateDoc } from '@/lib/templates/types'

function component(params: Record<string, unknown>): TemplateComponent {
  // 老结构（`{ field, label? }` / 逗号串）要能读，所以这里按 unknown 传参
  return { id: 'radar', enabled: true, params: params as TemplateComponent['params'] }
}

describe('雷达图模型', () => {
  it('维度：有序、去空、去重、封顶 8 个，轴名即落盘键', () => {
    expect(
      radarDimensionsOf(component({ dimensions: ['力量', ' ', '敏捷', '力量', '智力'] })),
    ).toEqual([{ label: '力量' }, { label: '敏捷' }, { label: '智力' }])
    expect(
      radarDimensionsOf(component({ dimensions: Array.from({ length: 12 }, (_, index) => `d${index}`) })),
    ).toHaveLength(8)
    // 老写法：逗号串也认
    expect(radarDimensionsOf(component({ dimensions: '力量,敏捷、智力' }))).toEqual([
      { label: '力量' },
      { label: '敏捷' },
      { label: '智力' },
    ])
    // 老写法：字段键 + 轴名分开的，轴名优先；没有轴名就用字段键
    expect(
      radarDimensionsOf(component({ dimensions: [{ field: 'physical', label: '力量' }, { field: '敏捷' }] })),
    ).toEqual([{ label: '力量' }, { label: '敏捷' }])
    // 轴名超长截到 24，与模板参数校验同一个上限
    expect(radarDimensionsOf(component({ dimensions: ['一'.repeat(40)] }))[0].label).toHaveLength(24)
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

  it('参数契约：轴名数组可往返校验，旧结构也放行', () => {
    const withAxes: TemplateDoc = {
      id: 'character',
      name: '角色',
      aliases: [],
      components: [
        {
          id: 'radar',
          enabled: true,
          params: { dimensions: [{ label: '力量' }, { label: '敏捷' }] },
        },
      ],
    }
    expect(validateTemplateParams(withAxes)).toEqual([])
    const withStrings: TemplateDoc = {
      ...withAxes,
      components: [{ id: 'radar', enabled: true, params: { dimensions: ['力量'] } }],
    }
    expect(validateTemplateParams(withStrings)).toEqual([])
    const withLegacyFields: TemplateDoc = {
      ...withAxes,
      components: [
        {
          id: 'radar',
          enabled: true,
          params: { dimensions: [{ field: 'physical', label: '力量' }] } as unknown as TemplateComponent['params'],
        },
      ],
    }
    expect(validateTemplateParams(withLegacyFields)).toEqual([])
    const duplicated: TemplateDoc = {
      ...withAxes,
      components: [
        { id: 'radar', enabled: true, params: { dimensions: [{ label: '力量' }, { label: '力量' }] } },
      ],
    }
    expect(validateTemplateParams(duplicated).length).toBeGreaterThan(0)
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

describe('雷达图轴名登记', () => {
  const doc = (id: string, name: string, extra: TemplateComponent[] = []): TemplateDoc => ({
    id,
    name,
    aliases: [],
    components: [
      { id: 'radar', enabled: true, params: { dimensions: [{ label: '力量' }, { label: '敏捷' }] } },
      ...extra,
    ],
  })

  it('角色轴落 character、笔记轴落 worldEntry', () => {
    expect(collectRadarAxisKeys([doc('character', '角色'), doc('custom-note', '笔记', [{ id: 'body', enabled: true }])]))
      .toEqual({ character: ['力量', '敏捷'], worldEntry: ['力量', '敏捷'] })
  })

  it('组件禁用也登记 —— 禁用只是不显示，盘上的值不该被当陌生键丢掉', () => {
    const disabled: TemplateDoc = {
      id: 'character',
      name: '角色',
      aliases: [],
      components: [
        { id: 'radar', enabled: false, params: { dimensions: [{ label: '幸运' }] } },
      ],
    }
    expect(collectRadarAxisKeys([disabled]).character).toEqual(['幸运'])
  })

  it('没接线的宿主（事件 / 国家）与没有雷达图的模板都不产生键', () => {
    expect(
      collectRadarAxisKeys([
        doc('event', '事件'),
        doc('country', '国家'),
        { id: 'custom-note', name: '笔记', aliases: [], components: [{ id: 'body', enabled: true }] },
      ]),
    ).toEqual({ character: [], worldEntry: [] })
  })
})
