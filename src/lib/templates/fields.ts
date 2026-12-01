/**
 * 模板的「基本信息」字段 —— 从**选中的基本信息组件**取，不再内嵌在模板里。
 *
 * 模板只存 `info.params.group = <InfoGroup id>`；组件的字段 / 名字独立维护。
 * 兼容老数据：没有 `group` 但还有 `info.params.fields` 的模板按内联字段读。
 *
 * 两种字段写法都认（老数据）：
 * - `fields: [物种, 习性]`
 * - `fields: 物种,习性`
 */
import type { TemplateDoc } from './types'
import { isNoteTemplate } from './note'
import { getInfoGroups, isSpecialInfoFieldType, type InfoFieldType, type InfoGroup } from './info-groups'
import { radarDimensionsOf } from '@/lib/radar'

const SPLIT = /[,，、]/

function normalizeKeys(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const keys = raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item !== '')
    return keys.length === 0 ? [] : [...new Set(keys)]
  }
  if (typeof raw === 'string') {
    const keys = raw
      .split(SPLIT)
      .map((item) => item.trim())
      .filter((item) => item !== '')
    return keys.length === 0 ? [] : [...new Set(keys)]
  }
  return undefined
}

/**
 * 模板基本信息用到的字段键。
 * - 有 `group`：读组件；组件被删 / 找不到 → `[]`（不猜）
 * - 没有 `group`：读老的内联 `fields`
 * - 都没有：`undefined` = 回落到字段表里的全部自定义字段
 */
export function templateFieldKeys(doc: TemplateDoc, groups?: readonly InfoGroup[]): string[] | undefined {
  const info = doc.components.find((component) => component.id === 'info')
  const groupId = info?.params?.group
  if (typeof groupId === 'string' && groupId !== '') {
    const group = (groups ?? getInfoGroups()).find((item) => item.id === groupId)
    if (group) {
      /**
       * 只有 `note` 宿主的组件字段是**自建键**（落 `WorldEntry.custom`）。
       *
       * 角色 / 事件的组件字段是**实体列 id**（`race` / `birthday`），
       * 它们由 `lib/fields/defaults.ts` 的 `FieldConfig` 管，不能混进自定义键
       * 词表 —— 混进去会被当成“声明了但永远不出现的自建字段”，
       * 还会让落盘侧的键集合凭空变大。
       */
      if (group.for !== undefined && group.for !== 'note') return undefined
      return [...group.fields]
    }
  }
  return normalizeKeys(info?.params?.fields)
}

/** 全部模板用到的字段键（给 frontmatter 词汇表登记用） */
export function collectTemplateFieldKeys(docs: TemplateDoc[], groups?: readonly InfoGroup[]): string[] {
  const out = new Set<string>()
  const resolved = groups ?? getInfoGroups()
  for (const doc of docs) {
    if (!isNoteTemplate(doc)) continue
    const keys = templateFieldKeys(doc, resolved) ?? []
    const types = templateFieldTypes(doc, resolved) ?? {}
    for (const key of keys) {
      // 特殊字段（时间 / 结束时间 / 地点）写的是词条自己的列，不是 frontmatter 自建键 ——
      // 登记进来会让 scan 去读一个永远不存在的键，落盘时还会凭空多写一个空键
      if (isSpecialInfoFieldType(types[key])) continue
      out.add(key)
    }
  }
  return [...out]
}

/**
 * 模板基本信息每个字段的**控件类型**（只有笔记型组件有；列型宿主归 `lib/fields`）。
 *
 * 与 `templateFieldKeys` 同源 —— 键从哪来，类型就从哪来，别让两处各算一遍。
 */
export function templateFieldTypes(
  doc: TemplateDoc,
  groups?: readonly InfoGroup[],
): Record<string, InfoFieldType> | undefined {
  const info = doc.components.find((component) => component.id === 'info')
  const groupId = info?.params?.group
  if (typeof groupId !== 'string' || groupId === '') return undefined
  const group = (groups ?? getInfoGroups()).find((item) => item.id === groupId)
  if (!group || (group.for !== undefined && group.for !== 'note')) return undefined
  return group.types && Object.keys(group.types).length > 0 ? { ...group.types } : undefined
}

/**
 * 模板基本信息的**显示名**（键 → 名字）。
 *
 * 和 `templateFieldKeys` / `templateFieldTypes` 同一套取法：有 group 读 group，
 * 列型宿主返回 `undefined`（那边的显示名在 `FieldConfig` 里）。
 */
export function templateFieldLabels(
  doc: TemplateDoc,
  groups?: readonly InfoGroup[],
): Record<string, string> | undefined {
  const info = doc.components.find((component) => component.id === 'info')
  const groupId = info?.params?.group
  if (typeof groupId !== 'string' || groupId === '') return undefined
  const group = (groups ?? getInfoGroups()).find((item) => item.id === groupId)
  if (!group || (group.for !== undefined && group.for !== 'note')) return undefined
  return group.labels && Object.keys(group.labels).length > 0 ? { ...group.labels } : undefined
}

/**
 * 雷达图的轴名 —— **同时是数值的落盘键**（`力量: 8`）。
 *
 * 轴名不属于字段表，也不会出现在「基本信息」里，所以它必须单独登记进
 * 「模板字段」词表（`setTemplateCustomFieldKeys`），否则 `scan` 不读、`serialize` 不写：
 * 填好的值会在重启后消失。
 *
 * - 角色模板的轴落 `Character.custom`（kind `character`）
 * - 笔记模板（词条 / 宠物 / 武器 / 自建）的轴落 `WorldEntry.custom`（kind `worldEntry`）
 * - 事件 / 国家还没接线（`support.ts` 的 `WIRED_BY_TEMPLATE`），不登记
 *
 * 组件被禁用也照样登记：禁用只是「不显示」，盘上的值不该因此被当成陌生键。
 */
export function collectRadarAxisKeys(docs: TemplateDoc[]): {
  character: string[]
  worldEntry: string[]
} {
  const character = new Set<string>()
  const worldEntry = new Set<string>()
  for (const doc of docs) {
    const radar = doc.components.find((component) => component.id === 'radar')
    if (radar === undefined) continue
    const axes = radarDimensionsOf(radar)
      .map((dimension) => dimension.label)
      .filter((label) => label !== '')
    if (axes.length === 0) continue
    if (doc.id === 'character') {
      for (const axis of axes) character.add(axis)
    } else if (isNoteTemplate(doc)) {
      for (const axis of axes) worldEntry.add(axis)
    }
  }
  return { character: [...character], worldEntry: [...worldEntry] }
}
