'use client'

/**
 * 雷达图组件（`radar`）的呈现块。
 *
 * 数据无关：值由宿主传入（角色读表单里的 `custom`、笔记读行上的 `custom`），
 * 这里只负责画与编辑。两种视图共用同一份数据：
 * - **表格**：直接改数值（唯一入口），空值保持空、不写 0；
 * - **图表**：只读，空值落在圆心并明确提示，越界按刻度上限画并提示。
 *
 * 「默认视图」来自模板参数；这一篇里临时切换只改本地 state，不回写模板。
 */
import { useEffect, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { CHIP, CHIP_ON, FIELD_LABEL, FIELD_ROW, FIELD_INPUT, ROUND_ITEM } from '@/lib/ui-tokens'
import {
  radarValueIssue,
  type RadarDatum,
  type RadarView,
} from '@/lib/radar'
import { ComponentSection } from '../ComponentSection'
import { RadarChart } from '../RadarChart'

export interface RadarBlockDimension {
  /** 自建字段键 */
  key: string
  /** 轴标签（字段显示名） */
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
  /** 没有维度 / 想改维度时跳去模板参数 */
  onConfigure?: () => void
}

export function RadarBlock({
  dimensions,
  scale,
  defaultView,
  showTitle = true,
  title = '雷达图',
  onValueChange,
  onConfigure,
}: RadarBlockProps) {
  const [view, setView] = useState<RadarView>(defaultView)

  // 模板参数改了默认视图：跟着切，但不要覆盖用户在这一篇里刚选的
  useEffect(() => {
    setView(defaultView)
  }, [defaultView])

  if (dimensions.length === 0) {
    return (
      <ComponentSection
        divider={false}
        title={showTitle ? title : undefined}
        action={
          onConfigure ? (
            <button
              type="button"
              onClick={onConfigure}
              className="flex items-center gap-1 text-micro text-ink-muted transition-colors hover:text-ink"
            >
              <SlidersHorizontal size={12} strokeWidth={2} />
              选择维度
            </button>
          ) : undefined
        }
      />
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
  const missing = data.filter((point) => point.value === null).length
  const overflow = data.filter((point) => point.value !== null && point.value > scale).length
  const negative = data.filter((point) => point.value !== null && point.value < 0).length

  const action = (
    <span className="flex items-center gap-0.5">
      <button
        type="button"
        aria-pressed={view === 'table'}
        onClick={() => setView('table')}
        className={view === 'table' ? CHIP_ON : `${CHIP} transition-colors hover:text-ink`}
      >
        表格
      </button>
      <button
        type="button"
        aria-pressed={view === 'chart'}
        onClick={() => setView('chart')}
        className={view === 'chart' ? CHIP_ON : `${CHIP} transition-colors hover:text-ink`}
      >
        图表
      </button>
      {onConfigure ? (
        <button
          type="button"
          onClick={onConfigure}
          title="配置维度"
          aria-label="配置维度"
          className="ml-0.5 flex h-6 w-6 items-center justify-center text-ink-faint transition-colors hover:text-ink"
        >
          <SlidersHorizontal size={12} strokeWidth={2} />
        </button>
      ) : null}
    </span>
  )

  return (
    <ComponentSection divider={false} title={showTitle ? title : undefined} action={action}>
      {view === 'chart' ? (
        <div className="flex flex-col items-start gap-2">
          {dimensions.length < 3 ? (
            <p className="text-caption text-ink-faint">至少 3 个维度才画得出雷达图。</p>
          ) : (
            <RadarChart points={data} max={scale} />
          )}
          {missing > 0 || overflow > 0 || negative > 0 ? (
            <p className="text-caption text-ink-faint">
              {[
                missing > 0 ? `${missing} 个维度未填（图中落在圆心）` : '',
                overflow > 0 ? `${overflow} 个维度超出 0–${scale}（图中按上限）` : '',
                negative > 0 ? `${negative} 个维度小于 0（图中按 0）` : '',
              ]
                .filter(Boolean)
                .join('；')}
            </p>
          ) : null}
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
    </ComponentSection>
  )
}
