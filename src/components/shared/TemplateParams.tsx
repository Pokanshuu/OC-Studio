'use client'

/**
 * 模板组件参数：轻量选项 + 「基本信息」组件选择器。
 *
 * **基本信息不是模板的一部分**：这里只负责从 `InfoGroup` 库里**选一个**，
 * 或者新建一个。字段的增删改在「自定义组件 › 基本信息」里做，入口是每行的设置键。
 *
 * 参数键 / 可选值 / 默认值来自 `lib/templates/params.ts`，这里只负责画。
 */
import { useState } from 'react'
import { Plus, SlidersHorizontal, X } from 'lucide-react'
import { useInfoGroups } from '@/lib/templates/info-groups'
import { RADAR_MAX_DIMENSIONS, radarDimensionsOf } from '@/lib/radar'
import { DragHandle, SortableList, moveId, useSortableItem } from '@/components/shared/list-dnd'
import { toast } from 'sonner'
import { templateParamsFor, type TemplateParamDef, type TemplateParamValue } from '@/lib/templates/params'
import { createInfoGroup, selectableInfoGroups, type InfoGroup } from '@/lib/templates/info-groups'
import {
  createBodyGroup,
  selectableBodyGroups,
  useBodyGroups,
  type BodyGroup,
} from '@/lib/templates/body-groups'
import { bodyGroupIdOfTemplate } from '@/lib/templates/body-preset'
import type { RadarDimensionSpec, TemplateComponent, TemplateDoc } from '@/lib/templates/types'
import { useSettingsTrigger } from '@/components/layout/SettingsTriggerContext'
import { ADD_ACTION, CHIP, CHIP_ON, ICON_BTN, INPUT_LINE } from '@/lib/ui-tokens'

/**
 * 行内参数：只放轻量选项（分段按钮）。
 *
 * `defs` 由调用方从 `templateParamsFor` 拿——**已经按宿主过滤过**；
 * 不要在这里重新按组件 id 算一遍，否则会给「这一宿主不消费」的参数也画按钮。
 */
export function TemplateParamRow({
  component,
  defs,
  onChange,
}: {
  component: TemplateComponent
  defs: TemplateParamDef[]
  onChange: (key: string, value: string | number | boolean) => void
}) {
  const rows = defs.filter((def) => def.kind === 'choice')
  if (rows.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-3 py-2">
      {rows.map((def) => {
        const current = component.params?.[def.key] ?? def.fallback
        return (
          <div key={def.key} className="flex items-center gap-1.5">
            <span className="text-micro text-ink-faint">{def.label}</span>
            <div className="flex items-center gap-0.5">
              {def.options.map((option) => {
                const selected = current === option.value
                return (
                  <button
                    key={String(option.value)}
                    type="button"
                    onClick={() => onChange(def.key, option.value)}
                    aria-pressed={selected}
                    className={
                      selected ? CHIP_ON : `${CHIP} transition-colors hover:text-ink`
                    }
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * 文本参数（目前只有「标题文案」）：失焦 / 回车保存，清空 = 恢复默认文案。
 *
 * 标题文案是**模板级**的，不是这一篇笔记的；`key` 由调用方带上 `doc.id`，
 * 切模板时整个输入框重来，避免把上一份模板的草稿带过去。
 */
export function TemplateTextParamRow({
  def,
  component,
  onChange,
}: {
  def: TemplateParamDef
  component: TemplateComponent
  onChange: (key: string, value: string) => void
}) {
  const saved = typeof component.params?.[def.key] === 'string' ? (component.params[def.key] as string) : ''
  const [draft, setDraft] = useState(saved)
  const commit = (): void => {
    const next = draft.trim()
    if (next === saved) return
    onChange(def.key, next)
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 last:border-b-0">
      <span className="text-ui text-ink">{def.label}</span>
      <input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        placeholder="默认"
        aria-label={def.label}
        className={`${INPUT_LINE} max-w-[180px]`}
      />
    </div>
  )
}

/**
 * 一行维度：拖拽手柄 + 轴名输入 + 移除。
 *
 * **轴名就是落盘键**：改轴名等于换一个 frontmatter 属性，旧名的值不会跟过来
 * （文件里旧值仍然留着，不删）。所以这里在失焦 / 回车时一次性提交，
 * 不每敲一个字写一次模板文件；空名或与其它轴重名会被拒绝（轴名是唯一键）。
 *
 * 拖拽手感与设置里的字段表 / 模板编排一致（`SortableList` + `useSortableItem`）。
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
        placeholder="轴名（如 力量）"
        aria-label={`轴名：${dimension.label}`}
        aria-invalid={invalid || undefined}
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
        className={`${ICON_BTN} hover:text-error`}
      >
        <X size={13} strokeWidth={2} />
      </button>
    </div>
  )
}

/**
 * 雷达图的维度：**自己维护轴名，不挑字段**。
 *
 * 与「基本信息」彻底解耦：这里只有轴名（同时是数值的落盘键），
 * 不读字段表、不读基本信息组件 —— 用雷达图不需要先建数字字段。
 * 数值在条目自己的雷达块表格里填，落成 frontmatter 属性（`力量: 8`）。
 *
 * 有序、最多 8 个；新增用底部输入框回车，改名 / 删行在行内。
 */
export function TemplateRadarDimensions({
  component,
  onChange,
}: {
  component: TemplateComponent
  onChange: (next: RadarDimensionSpec[]) => void
}) {
  const selected = radarDimensionsOf(component)
  const [draft, setDraft] = useState('')
  const names = selected.map((dimension) => dimension.label)
  const full = selected.length >= RADAR_MAX_DIMENSIONS

  const add = (): void => {
    const label = draft.trim()
    if (label === '' || names.includes(label) || full) return
    setDraft('')
    onChange([...selected, { label }])
  }
  const remove = (label: string): void => {
    onChange(selected.filter((dimension) => dimension.label !== label))
  }
  const rename = (from: string, to: string): void => {
    onChange(selected.map((dimension) => (dimension.label === from ? { label: to } : dimension)))
  }
  const reorder = (activeId: number | string, overId: number | string): void => {
    const byName = new Map(selected.map((dimension) => [dimension.label, dimension]))
    const next = moveId(names, String(activeId), String(overId))
    onChange(next.map((name) => byName.get(name)).filter((item): item is RadarDimensionSpec => item !== undefined))
  }

  return (
    <div className="flex flex-col gap-2 border-b border-line px-3 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ui text-ink">维度</span>
        <span className="text-micro text-ink-faint">
          {selected.length}/{RADAR_MAX_DIMENSIONS} · 建议 3–8 个
        </span>
      </div>

      {selected.length === 0 ? (
        <p className="text-caption text-ink-faint">还没加维度。轴名就是条目的属性名（如「力量」）。</p>
      ) : (
        <SortableList ids={names} onReorder={reorder} layout="list">
          <div className="flex flex-col rules-end">
            {selected.map((dimension) => (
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
      )}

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
          placeholder={full ? '最多 8 个维度' : '加一个轴名，回车'}
          disabled={full}
          aria-label="新增轴名"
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

function nextGroupName(groups: readonly InfoGroup[]): string {
  const names = new Set(groups.map((group) => group.name))
  let name = '新基本信息组件'
  let counter = 2
  while (names.has(name)) {
    name = `新基本信息组件 ${counter}`
    counter += 1
  }
  return name
}

/**
 * 基本信息组件选择器：**只给笔记宿主**（词条 / 宠物 / 武器 / 自建模板）。
 *
 * 列型宿主（角色 / 事件）的字段表是全局唯一真源、模板只是引用它，选了也不生效 ——
 * 参数层就不向它们开放（`params.ts` 的 `templateAcceptsParam`），这里自然不会被展开；
 * 跳字段表的入口是编辑器「基本信息」标题行的悬停设置键。
 *
 * 列表按宿主过滤（`selectableInfoGroups`）：自建组件的字段是自建键，不能出现在
 * 实体宿主里，反之亦然。
 */
function InfoGroupPicker({
  doc,
  onSelect,
}: {
  doc: TemplateDoc
  onSelect: (groupId: string) => void
}) {
  const groups = useInfoGroups()
  const { openSettings } = useSettingsTrigger()
  const info = doc.components.find((component) => component.id === 'info')
  const groupId = typeof info?.params?.group === 'string' ? info.params.group : ''
  // 老数据的内联字段有两种写法：数组，或逗号串（`fields: 物种,习性`）。
  // 认不出来就等于「设置里看不见、渲染却在用」，所以两种都收。
  const rawLegacyFields = groupId === '' ? info?.params?.fields : undefined
  const parsedLegacy = Array.isArray(rawLegacyFields)
    ? rawLegacyFields.filter((item): item is string => typeof item === 'string')
    : typeof rawLegacyFields === 'string'
      ? rawLegacyFields.split(/[,，、]/).map((item) => item.trim()).filter((item) => item !== '')
      : undefined
  const legacyFields = parsedLegacy !== undefined && parsedLegacy.length > 0 ? parsedLegacy : undefined

  const current = groups.find((group) => group.id === groupId)
  const candidates = selectableInfoGroups(doc.id, groups)
  // 历史上选过、但现在不在候选里的组件仍列出来（否则看不到也换不掉）
  const list =
    current && !candidates.some((group) => group.id === current.id)
      ? [current, ...candidates]
      : candidates

  const create = (): void => {
    void createInfoGroup({ name: nextGroupName(groups) })
      .then((group) => {
        onSelect(group.id)
        openSettings('world', 'components', `group:${group.id}`)
      })
      .catch((err: unknown) => {
        // 静默失败 = 「点了没反应」：重名、库没就绪都得说一句
        toast.error('新建基本信息组件失败', {
          description: err instanceof Error ? err.message : String(err),
        })
      })
  }

  /** 老数据的内联字段：一键收成组件，之后模板只存选择 */
  const saveLegacy = (): void => {
    void createInfoGroup({ name: nextGroupName(groups), fields: legacyFields ?? [] })
      .then((group) => {
        onSelect(group.id)
        openSettings('world', 'components', `group:${group.id}`)
      })
      .catch((err: unknown) => {
        toast.error('保存内联字段失败', {
          description: err instanceof Error ? err.message : String(err),
        })
      })
  }

  return (
    <div className="flex flex-col">
      <div className="px-3 py-1.5">
        <span className="text-micro text-ink-faint">基本信息组件</span>
      </div>

      <div className="flex flex-col rules-end">
        {list.map((group) => {
          const selected = group.id === groupId
          return (
            <div
              key={group.id}
              className="row-rule flex items-center gap-1 px-3 py-1.5"
            >
              <button
                type="button"
                onClick={() => onSelect(group.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    selected ? 'border-ink-muted' : 'border-line'
                  }`}
                >
                  {selected ? <span className="h-2 w-2 rounded-full bg-ink-muted" /> : null}
                </span>
                <span className={`min-w-0 flex-1 truncate text-ui ${selected ? 'text-ink' : 'text-ink-muted'}`}>
                  {group.name}
                </span>
                <span className="shrink-0 text-micro text-ink-faint">{group.fields.length} 个字段</span>
              </button>
              <button
                type="button"
                onClick={() => openSettings('world', 'components', `group:${group.id}`)}
                title="编辑基本信息组件"
                aria-label={`编辑基本信息组件「${group.name}」`}
                className={`${ICON_BTN} shrink-0`}
              >
                <SlidersHorizontal size={13} strokeWidth={2} />
              </button>
            </div>
          )
        })}
      </div>

      {legacyFields !== undefined ? (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5">
          <span className="min-w-0 truncate text-caption text-ink-faint">本模板内联字段（旧）</span>
          <button
            type="button"
            onClick={saveLegacy}
            className="shrink-0 text-caption text-ink-muted transition-colors hover:text-ink"
          >
            存为组件
          </button>
        </div>
      ) : null}

      <div className="px-3 pb-1">
        <button type="button" onClick={create} className={`${ADD_ACTION} mt-1 pl-0`}>
          <Plus size={13} strokeWidth={2} />
          新建基本信息组件
        </button>
      </div>
    </div>
  )
}

function nextBodyGroupName(groups: readonly BodyGroup[]): string {
  const names = new Set(groups.map((group) => group.name))
  let name = '新正文组件'
  let counter = 2
  while (names.has(name)) {
    name = `新正文组件 ${counter}`
    counter += 1
  }
  return name
}

/**
 * 正文组件选择器：与「基本信息组件」同一个交互 —— 列出可选组件、选中即写
 * `body.params.group`，每行右侧的设置键跳到骨架编辑器，底部可以新建一个。
 *
 * 与基础信息不同的是：正文组件可以「没有骨架」(`空`)，那也算一种正当选择。
 */
function BodyGroupPicker({
  doc,
  onSelect,
}: {
  doc: TemplateDoc
  onSelect: (groupId: string) => void
}) {
  const groups = useBodyGroups()
  const { openSettings } = useSettingsTrigger()
  const selectedId = bodyGroupIdOfTemplate(doc.id)
  const options = selectableBodyGroups(doc.id, groups)

  const create = (): void => {
    void createBodyGroup({ name: nextBodyGroupName(groups) })
      .then((group) => {
        onSelect(group.id)
        openSettings('world', 'components', `body:${group.id}`)
      })
      .catch((err: unknown) => {
        toast.error('新建失败', { description: err instanceof Error ? err.message : String(err) })
      })
  }

  return (
    <div className="flex flex-col">
      <div className="px-3 py-1.5">
        <span className="text-micro text-ink-faint">正文组件</span>
      </div>

      <div className="flex flex-col rules-end">
        {options.map((group) => {
          const selected = group.id === selectedId
          return (
            <div key={group.id} className="row-rule flex items-center gap-1 px-3 py-1.5">
              <button
                type="button"
                onClick={() => onSelect(group.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    selected ? 'border-ink-muted' : 'border-line'
                  }`}
                >
                  {selected ? <span className="h-2 w-2 rounded-full bg-ink-muted" /> : null}
                </span>
                <span className={`min-w-0 flex-1 truncate text-ui ${selected ? 'text-ink' : 'text-ink-muted'}`}>
                  {group.name}
                </span>
                <span className="shrink-0 text-micro text-ink-faint">
                  {group.markdown.trim() === '' ? '空' : '已设'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => openSettings('world', 'components', `body:${group.id}`)}
                title="编辑正文组件"
                aria-label={`编辑正文组件「${group.name}」`}
                className={`${ICON_BTN} shrink-0`}
              >
                <SlidersHorizontal size={13} strokeWidth={2} />
              </button>
            </div>
          )
        })}
      </div>

      <p className="px-3 pb-1 pt-0.5 text-micro text-ink-faint">
        骨架只铺给新建的条目，已有正文不动。
      </p>

      <div className="px-3 pb-1">
        <button type="button" onClick={create} className={`${ADD_ACTION} mt-1 pl-0`}>
          <Plus size={13} strokeWidth={2} />
          新建正文组件
        </button>
      </div>
    </div>
  )
}

/**
 * 一个组件能编的全部参数。`info` 走组件选择器；其余组件走轻量参数行。
 * 没登记 / 没有消费方的组件返回 `null`（调用方据此决定是否显示设置按钮）。
 */
export function TemplateComponentParams({
  doc,
  component,
  onChange,
}: {
  doc: TemplateDoc
  component: TemplateComponent
  onChange: (key: string, value: TemplateParamValue) => void
}) {
  const defs = templateParamsFor(doc.id, component.id, doc)
  if (component.id === 'info') {
    if (defs.length === 0) return null
    return <InfoGroupPicker doc={doc} onSelect={(groupId) => onChange('group', groupId)} />
  }
  if (component.id === 'body') {
    if (defs.length === 0) return null
    return <BodyGroupPicker doc={doc} onSelect={(groupId) => onChange('group', groupId)} />
  }
  if (defs.length === 0) return null
  const choiceDefs = defs.filter((def) => def.kind === 'choice')
  const textDefs = defs.filter((def) => def.kind === 'text')
  const dimensionDefs = defs.filter((def) => def.kind === 'dimensions')
  return (
    <div className="flex flex-col">
      {choiceDefs.length > 0 ? (
        <TemplateParamRow component={component} defs={choiceDefs} onChange={onChange} />
      ) : null}
      {dimensionDefs.length > 0 ? (
        <TemplateRadarDimensions
          component={component}
          onChange={(next) => onChange('dimensions', next)}
        />
      ) : null}
      {textDefs.map((def) => (
        <TemplateTextParamRow
          key={`${doc.id}-${def.key}`}
          def={def}
          component={component}
          onChange={onChange}
        />
      ))}
    </div>
  )
}
