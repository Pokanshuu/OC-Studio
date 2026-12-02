'use client'

/**
 * 雷达图的维度编辑器 —— **只在编辑界面**就地出现（雷达图区块标题行的「维度」）。
 *
 * 为什么在这里而不是设置里：维度跟着数据走。填值的地方就在这条条目上，
 * 加一根轴应该顺手在图上加，而不是先离开编辑器、找设置 › 模板、再回来。
 *
 * 维度落在 `radar.params.dimensions`（`shared/use-radar-dimensions.ts` 写回）。
 * 轴名同时是数值的落盘键（frontmatter `力量: 8`），所以：
 * - 改名 = 换一个属性，旧名的值留在文件里不删（不丢数据，只是不再被这张图读出来）
 * - 轴名唯一：空名 / 与其它轴重名会被挡住
 * - 失焦 / 回车才提交，不每敲一个字写一次模板文件
 *
 * 交互与设置里的字段表一致（`SortableList` + `useSortableItem`，唯一入口是手柄）。
 */
import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import {
  RADAR_MAX_DIMENSIONS,
  RADAR_MAX_LABEL,
} from '@/lib/radar'
import type { RadarDimensionSpec } from '@/lib/templates/types'
import { DragHandle, SortableList, moveId, useSortableItem } from '@/components/shared/list-dnd'
import { ADD_ACTION } from '@/lib/ui-tokens'

/**
 * 一行维度：拖拽手柄 + 轴名输入 + 移除。
 *
 * 输入是「草稿」：提交才写模板。回滚（Esc / 删行）要把草稿一起还原，
 * 否则删掉一行后输入框里还挂着别的轴的名字。
 */
function RadarDimensionRow({
  dimension,
  taken,
  onChange,
  onRemove,
}: {
  dimension: RadarDimensionSpec
  /** 其它轴已占用的名字（重名要挡住） */
  taken: ReadonlySet<string>
  onChange: (label: string) => void
  onRemove: () => void
}) {
  const { setNodeRef, style, attributes, listeners } = useSortableItem(dimension.label, false)
  const [draft, setDraft] = useState(dimension.label)
  const [invalid, setInvalid] = useState(false)

  const commit = (): void => {
    const next = draft.trim()
    if (next === dimension.label) {
      setInvalid(false)
      return
    }
    if (next === '' || taken.has(next)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    onChange(next)
  }

  return (
    <div ref={setNodeRef} style={style} className="row-rule flex items-center gap-1 py-1">
      <DragHandle handleProps={{ attributes, listeners }} />
      <input
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value)
          setInvalid(false)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            setDraft(dimension.label)
            setInvalid(false)
            event.currentTarget.blur()
          }
        }}
        placeholder="轴名"
        aria-label={`轴名：${dimension.label}`}
        aria-invalid={invalid || undefined}
        maxLength={RADAR_MAX_LABEL}
        className="h-6 min-w-0 flex-1 border-b border-line bg-transparent text-caption text-ink placeholder:text-ink-faint focus:border-line-hover focus:outline-none aria-[invalid]:border-error"
      />
      <button
        type="button"
        onClick={() => {
          // 撤销这次输入，避免删行后输入框里还挂着别的轴的名字
          setDraft(dimension.label)
          onRemove()
        }}
        aria-label={`移除 ${dimension.label}`}
        className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-faint transition-colors hover:text-error"
      >
        <X size={13} strokeWidth={2} />
      </button>
    </div>
  )
}

/**
 * 维度编辑器本体：有序、最多 8 个；拖拽排序、行内改名、X 移除、回车新增。
 *
 * 不画外框（写作面没有卡片 / 描边）：行与行之间靠 `row-rule`，容器自己不带边距，
 * 由宿主与相邻内容拉开间距。
 */
export function RadarDimensionEditor({
  dimensions,
  onChange,
}: {
  dimensions: RadarDimensionSpec[]
  onChange: (next: RadarDimensionSpec[]) => void
}) {
  const [draft, setDraft] = useState('')
  const names = dimensions.map((dimension) => dimension.label)
  const full = dimensions.length >= RADAR_MAX_DIMENSIONS

  const add = (): void => {
    const label = draft.trim()
    if (label === '' || names.includes(label) || full) return
    setDraft('')
    onChange([...dimensions, { label }])
  }
  const remove = (label: string): void => {
    onChange(dimensions.filter((dimension) => dimension.label !== label))
  }
  const rename = (from: string, to: string): void => {
    onChange(dimensions.map((dimension) => (dimension.label === from ? { label: to } : dimension)))
  }
  const reorder = (activeId: number | string, overId: number | string): void => {
    const byName = new Map(dimensions.map((dimension) => [dimension.label, dimension]))
    const next = moveId(names, String(activeId), String(overId))
    onChange(
      next
        .map((name) => byName.get(name))
        .filter((item): item is RadarDimensionSpec => item !== undefined),
    )
  }

  return (
    <div className="flex flex-col gap-1">
      {dimensions.length > 0 ? (
        <SortableList ids={names} onReorder={reorder} layout="list">
          <div className="flex flex-col rules-end">
            {dimensions.map((dimension) => (
              <RadarDimensionRow
                key={dimension.label}
                dimension={dimension}
                taken={new Set(names.filter((name) => name !== dimension.label))}
                onChange={(label) => rename(dimension.label, label)}
                onRemove={() => remove(dimension.label)}
              />
            ))}
          </div>
        </SortableList>
      ) : null}

      <div className="flex items-center gap-1">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              add()
            }
          }}
          placeholder={full ? `最多 ${RADAR_MAX_DIMENSIONS} 个维度` : '轴名'}
          disabled={full}
          aria-label="新增轴名"
          maxLength={RADAR_MAX_LABEL}
          className="h-6 min-w-0 flex-1 border-b border-line bg-transparent text-caption text-ink placeholder:text-ink-faint focus:border-line-hover focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          onClick={add}
          disabled={full || draft.trim() === '' || names.includes(draft.trim())}
          className={`${ADD_ACTION} disabled:opacity-40`}
        >
          <Plus size={12} strokeWidth={2} />
          添加
        </button>
      </div>
    </div>
  )
}
