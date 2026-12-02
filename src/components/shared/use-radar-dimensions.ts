'use client'

/**
 * 在编辑界面改雷达图维度 —— 落在 `radar.params.dimensions`。
 *
 * 与关系的呈现切换同一条写路径（`shared/relations/use-relations-block.ts`）：
 * `setTemplateComponentParams` 从当前缓存合并，连点两下不会互相覆盖。
 * 条目的值仍然各存各的（轴名 = frontmatter 属性名）。
 *
 * 模板还没就绪时（角色编辑器允许没有模板）返回 `undefined`，
 * 雷达图区块据此不显示编辑入口 —— 不要在这里自己写一份「能不能编辑」的判断。
 */
import { useCallback } from 'react'
import { toast } from 'sonner'
import { setTemplateComponentParams } from '@/lib/templates/store'
import type { RadarDimensionSpec, TemplateDoc } from '@/lib/templates/types'

export function useRadarDimensionsWriter(
  template: TemplateDoc | undefined,
): ((next: RadarDimensionSpec[]) => void) | undefined {
  const templateId = template?.id
  const write = useCallback(
    (next: RadarDimensionSpec[]) => {
      if (templateId === undefined) return
      void setTemplateComponentParams(templateId, 'radar', { dimensions: next }).catch(
        (error: unknown) => {
          toast.error('模板保存失败', {
            description: error instanceof Error ? error.message : String(error),
          })
        },
      )
    },
    [templateId],
  )
  return template === undefined ? undefined : write
}
