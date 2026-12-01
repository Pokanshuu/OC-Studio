import { afterEach, describe, expect, it } from 'vitest'

import { serializeCharacter } from '@/lib/vault/serialize'
import {
  customFieldKeys,
  resetCustomFieldKeys,
  setCustomFieldKeys,
  setTemplateCustomFieldKeys,
} from '@/lib/vault/vault-field-keys'
import { collectRadarAxisKeys } from '@/lib/templates/fields'
import type { TemplateDoc } from '@/lib/templates/types'
import type { Character } from '@/types'
import type { SerializeContext } from '@/lib/vault/serialize'

/**
 * 雷达图轴名 = 落盘键：**这里钉住的是持久化那一半**。
 *
 * 轴名不属于字段表，如果没人把它登记进「模板字段」词表，`scan` 不读、`serialize` 不写 ——
 * 用户填好的值会在重启后消失，而且界面上看不出任何异常。所以：
 * 1. 模板里声明的轴名要能被收集出来（`collectRadarAxisKeys`）；
 * 2. 登记之后，`serialize` 才把 `custom[轴名]` 写成 frontmatter 属性；
 * 3. 没登记时一个字都不写（「删掉轴 → 文件里的旧值留着」靠的就是这条）。
 */

const ctx: SerializeContext = {
  nameOf: () => undefined,
  tagName: () => undefined,
}

function character(custom: Record<string, string>): Character {
  return {
    id: 1,
    name: '雷达测试',
    aliases: [],
    tags: [],
    relatedCharacters: [],
    relations: [],
    custom,
    createdAt: 1,
    updatedAt: 1,
    deleted: false,
    _syncStatus: 'synced',
    _lastModified: 1,
  } as unknown as Character
}

function radarTemplate(id: string, axes: string[]): TemplateDoc {
  return {
    id,
    name: id,
    aliases: [],
    components: [
      { id: 'radar', enabled: true, params: { dimensions: axes.map((label) => ({ label })) } },
      { id: 'body', enabled: true },
    ],
  }
}

function patchOfCustom(custom: Record<string, string>, prev: Character | null = null) {
  const current = character(custom)
  return serializeCharacter(current, prev, { entity: current, frontmatter: {} }, ctx)
}

afterEach(() => {
  resetCustomFieldKeys()
})

describe('雷达图轴名的落盘', () => {
  it('登记后，角色模板的轴名写进 frontmatter，也出现在自定义键词表里', () => {
    const keys = collectRadarAxisKeys([radarTemplate('character', ['力量', '敏捷'])])
    expect(keys.character).toEqual(['力量', '敏捷'])
    setCustomFieldKeys({ character: [] })
    setTemplateCustomFieldKeys(keys)

    expect(customFieldKeys('character')).toEqual(['力量', '敏捷'])
    const patch = patchOfCustom({ 力量: '8', 敏捷: '7' })
    expect(patch['力量']).toBe('8')
    expect(patch['敏捷']).toBe('7')
  })

  it('笔记宿主的轴名登记到 worldEntry', () => {
    const keys = collectRadarAxisKeys([radarTemplate('custom-note', ['魅力'])])
    expect(keys.worldEntry).toEqual(['魅力'])
    setTemplateCustomFieldKeys(keys)
    expect(customFieldKeys('worldEntry')).toEqual(['魅力'])
  })

  it('没登记（模板里没有这个轴）→ 一个字节都不写，旧值留在文件里', () => {
    setTemplateCustomFieldKeys({ character: [], worldEntry: [] })
    const patch = patchOfCustom({ 力量: '8' })
    expect(patch['力量']).toBeUndefined()
  })

  it('删掉轴之后，已经写进文件的旧值不会被新模板顺手清掉', () => {
    // 上一版模板有「力量」，盘上也是 8
    const prev = character({ 力量: '8' })
    setTemplateCustomFieldKeys({ character: ['力量'], worldEntry: [] })
    // 新模板删掉了这个轴 → 词表里不再有它
    setTemplateCustomFieldKeys({ character: [], worldEntry: [] })
    const patch = patchOfCustom({ 力量: '8' }, prev)
    expect(patch['力量']).toBeUndefined()
  })
})
