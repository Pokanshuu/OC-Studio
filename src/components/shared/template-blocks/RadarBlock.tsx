'use client'

/**
 * 雷达图组件（`radar`）的呈现块。
 *
 * 数据无关：值由宿主传入（角色读表单里的 `custom`、笔记读行上的 `custom`），
 * 这里只负责画、填、改维度。两种视图共用同一份数据：
 * - **表格**：直接改数值（唯一入口），空值保持空、不写 0；
 * - **图表**：只读，空值落在圆心。
 *
 * **维度在编辑界面改**：标题行右侧常显的「＋ 添加」就地展开编辑器，不跳设置。
 *
 * 视图切换照关系组件（`shared/relations/RelationsSection.tsx`）的规矩来：
 * **图标按钮、悬停才现、选中只换文字色**；「＋ 添加」用同一个 `ADD_ACTION` 原子、常显。
 *
 * 「默认视图」来自模板参数；这一篇里临时切换只改本地 state，不回写模板。
 */
import { useEffect, useState } from 'react'
import { Plus, Radar, Table2 } from 'lucide-react'
import { ADD_ACTION, FIELD_LABEL, FIELD_ROW, FIELD_INPUT, ROUND_CONTROL, ROUND_ITEM } from '@/lib/ui-tokens'
import { radarValueIssue, type RadarDatum, type RadarView } from '@/lib/radar'
import type { RadarDimensionSpec } from '@/lib/templates/types'
import { ComponentSection } from '../ComponentSection'
import { RadarChart } from '../RadarChart'
import { RadarDimensionEditor } from '../RadarDimensionEditor'

export interface RadarBlockDimension {
  /** 落盘键（就是轴名） */
  key: string
  /** 轴标签 */
  label: string
  /** 原始字符串（表格编辑用） */
  raw: string
}

interface RadarBlockProps {
  dimensions: RadarBlockDimension[]
  scale: number
  /** 模板参数给的默认视图；临时切换不回写 */
  defaultView: RadarView
  showTitle?: boolean
  title?: string
  /** 表格编辑：键 + 新原值；不传 = 只读 */
  onValueChange?: (key: string, value: string) => void
  /** 编辑维度：写模板参数；不传 = 没有编辑入口（导出 / 只读呈现） */
  onDimensionsChange?: (next: RadarDimensionSpec[]) => void
}

/** 与关系组件同一个按钮皮肤：24 见方、悬停铺一层、选中只换墨色 */
const VIEW_BTN = `flex h-6 w-6 shrink-0 items-center justify-center transition-colors hover:bg-[var(--oc-hover)] ${ROUND_CONTROL}`

export function RadarBlock({
  dimensions,
  scale,
  defaultView,
  showTitle = true,
  title = '雷达图',
  onValueChange,
  onDimensionsChange,
}: RadarBlockProps) {
  const [view, setView] = useState<RadarView>(defaultView)
  // 一根轴都没有 = 还没配过：直接把编辑器摊开，省一次「点一下才看见输入框」
  const [editingDimensions, setEditingDimensions] = useState(
    () => onDimensionsChange !== undefined && dimensions.length === 0,
  )

  // 模板参数改了默认视图：跟着切，但不要覆盖用户在这一篇里刚选的
  useEffect(() => {
    setView(defaultView)
  }, [defaultView])

  const dimensionSpecs: RadarDimensionSpec[] = dimensions.map((dimension) => ({
    label: dimension.label,
  }))

  // 切到表格 / 图表 = 离开维度编辑（三种状态互斥，标题行不越点越多）
  const showView = (next: RadarView): void => {
    setView(next)
    setEditingDimensions(false)
  }

  const toolbar = (
    <span className="flex items-center gap-2">
      {/* 视图切换：与关系组件同一套 —— 悬停才现、选中只换文字色 */}
      <span className="pointer-events-none flex items-center gap-0.5 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        <button
          type="button"
          aria-label="表格"
          aria-pressed={view === 'table'}
          onClick={() => showView('table')}
          className={`${VIEW_BTN} ${view === 'table' ? 'text-ink' : 'text-ink-faint hover:text-ink'}`}
        >
          <Table2 size={13} strokeWidth={2} />
        </button>
        <button
          type="button"
          aria-label="图表"
          aria-pressed={view === 'chart'}
          onClick={() => showView('chart')}
          className={`${VIEW_BTN} ${view === 'chart' ? 'text-ink' : 'text-ink-faint hover:text-ink'}`}
        >
          <Radar size={13} strokeWidth={2} />
        </button>
      </span>
      {/* 添加键常显（与关系区块的「＋ 添加」同一个原子）：点开就地编辑维度 */}
      {onDimensionsChange !== undefined ? (
        <button
          type="button"
          aria-label="添加维度"
          aria-expanded={editingDimensions}
          onClick={() => setEditingDimensions((open) => !open)}
          className={ADD_ACTION}
        >
          <Plus size={12} strokeWidth={2} />
          <span>添加</span>
        </button>
      ) : null}
    </span>
  )

  const dimensionEditor =
    editingDimensions && onDimensionsChange !== undefined ? (
      <RadarDimensionEditor dimensions={dimensionSpecs} onChange={onDimensionsChange} />
    ) : null

  if (dimensions.length === 0) {
    return (
      <ComponentSection divider={false} title={showTitle ? title : undefined} action={toolbar}>
        {dimensionEditor}
      </ComponentSection>
    )
  }

  const data: RadarDatum[] = dimensions.map((dimension) => ({
    key: dimension.key,
    label: dimension.label,
    raw: dimension.raw,
    value:
      dimension.raw.trim() === '' || !Number.isFinite(Number(dimension.raw))
        ? null
        : Number(dimension.raw),
  }))
  const issues = dimensions
    .map((dimension) => ({ key: dimension.key, issue: radarValueIssue(dimension.raw, scale) }))
    .filter((item): item is { key: string; issue: string } => item.issue !== null)

  return (
    <ComponentSection divider={false} title={showTitle ? title : undefined} action={toolbar}>
      <div className="flex flex-col gap-3">
        {dimensionEditor}
        {view === 'chart' ? (
          <div className="flex justify-center">
            <RadarChart points={data} max={scale} />
          </div>
        ) : (
          <div className={`flex flex-col rules-end ${ROUND_ITEM}`}>
            {dimensions.map((dimension) => {
              const issue = issues.find((item) => item.key === dimension.key)?.issue
              return (
                <div key={dimension.key} className={`${FIELD_ROW} gap-4`}>
                  <span className={`${FIELD_LABEL} shrink-0`}>{dimension.label}</span>
                  <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
                    {issue !== undefined ? (
                      <span className="shrink-0 text-micro text-warning">{issue}</span>
                    ) : null}
                    <input
                      type="text"
                      inputMode="decimal"
                      value={dimension.raw}
                      readOnly={onValueChange === undefined}
                      onChange={(event) => onValueChange?.(dimension.key, event.target.value)}
                      placeholder="—"
                      aria-label={`${dimension.label}数值`}
                      className={`${FIELD_INPUT} w-20 text-right tabular-nums ${onValueChange === undefined ? 'cursor-default' : ''}`}
                    />
                    <span className="w-10 shrink-0 text-micro text-ink-faint tabular-nums">/ {scale}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </ComponentSection>
  )
}
