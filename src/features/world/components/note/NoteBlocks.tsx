'use client'

/**
 * 笔记宿主的组件块 —— 把「模板里的组件 id」落到 `worldEntries` 的那一列。
 *
 * 与实体编辑器（角色 / 事件 / 国家）共用 `components/shared/template-blocks` 的呈现，
 * 这里只多一件事：**自己读写词条行**。所以世界观编辑器与分类条目编辑器可以共用同一套
 * 区块，不必各自再写一遍状态与保存管线。
 *
 * 标量字段（简介）防抖 700ms 写库，卸载时补一次；时间 / 地点是基本信息组件里的
 * 特殊字段行（`WorldCustomFields`），不在这里；
 * 图片类（头像 / 图片 / 图集）立即写 —— 选完图就该在盘上，不该等防抖。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { GalleryImage, WorldEntry, WorldRelation } from '@/types'
import type { RelationArrow } from '@/lib/relation-colors'
import type { TemplateComponent, TemplateDoc } from '@/lib/templates/types'
import { componentLabel, componentParam } from '@/lib/templates/params'
import { isCodexEntry } from '@/lib/entry-kinds'
import { RelationsSection } from '@/components/shared/relations/RelationsSection'
import { useRelationsBlock } from '@/components/shared/relations/use-relations-block'
import type {
  RelationCandidate,
  RelationRow,
  RelationTargetKind,
} from '@/components/shared/relations/types'
import { AvatarBlock, GalleryBlock, ImageBlock, RadarBlock, SummaryBlock } from '@/components/shared/template-blocks'
import { radarDimensionLabel, radarDimensionsOf } from '@/lib/radar'
import { useSettingsTrigger } from '@/components/layout/SettingsTriggerContext'
import { updateEntry } from '../../services'
import type { WorldFormData } from '../../types'
import { useNoteLinks } from '../../hooks/useNoteLinks'

function reportSaveError(err: unknown): void {
  toast.error('保存失败', { description: err instanceof Error ? err.message : String(err) })
}

/** 防抖写库：同一批字段合并成一次 update；卸载 / 切条目时补最后一笔 */
function useNotePatch(entryId: number): (patch: Partial<WorldFormData>) => void {
  const pending = useRef<Partial<WorldFormData>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const patch = pending.current
    pending.current = {}
    if (Object.keys(patch).length === 0) return
    void updateEntry(entryId, patch).catch(reportSaveError)
  }, [entryId])

  const schedule = useCallback(
    (patch: Partial<WorldFormData>) => {
      pending.current = { ...pending.current, ...patch }
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = setTimeout(flush, 700)
    },
    [flush],
  )

  useEffect(() => flush, [flush])

  return schedule
}

/** 立即写库（图片类） */
function useNoteWrite(entryId: number): (patch: Partial<WorldFormData>) => void {
  return useCallback(
    (patch: Partial<WorldFormData>) => {
      void updateEntry(entryId, patch).catch(reportSaveError)
    },
    [entryId],
  )
}

/**
 * 笔记的自定义字段：**一份状态给两个组件用**。
 *
 * 「基本信息」与「雷达图」都读写 `WorldEntry.custom`；以前 WorldCustomFields 自己
 * 持有一份 state，雷达图再持一份就必然打架（一边改了另一边不刷新）。现在提到
 * NoteTemplateContent 这一层，表格 / 字段行共用同一个对象与同一条 700ms 防抖。
 */
export function useNoteCustomDraft(entry: WorldEntry): {
  custom: Record<string, string>
  change: (next: Record<string, string>) => void
} {
  const [custom, setCustom] = useState<Record<string, string>>(() => ({ ...(entry.custom ?? {}) }))
  const pending = useRef<Record<string, string> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saved = useRef(JSON.stringify(entry.custom ?? {}))
  const entryIdRef = useRef(entry.id)

  const write = useCallback((next: Record<string, string>) => {
    void updateEntry(entry.id, { custom: next })
      .then(() => {
        saved.current = JSON.stringify(next)
      })
      .catch(reportSaveError)
  }, [entry.id])

  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const next = pending.current
    pending.current = null
    if (next !== null) write(next)
  }, [write])

  const change = useCallback((next: Record<string, string>) => {
    setCustom(next)
    pending.current = next
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      const pendingValue = pending.current
      pending.current = null
      if (pendingValue !== null) write(pendingValue)
    }, 700)
  }, [write])

  // 切条目：先把上一条的半截草稿提交出去，再换基线（不能把 A 的字段写到 B 上）
  useEffect(() => {
    if (entryIdRef.current === entry.id) return
    const previousId = entryIdRef.current
    const leftover = pending.current
    pending.current = null
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (leftover !== null) {
      void updateEntry(previousId, { custom: leftover }).catch(reportSaveError)
    }
    entryIdRef.current = entry.id
    saved.current = JSON.stringify(entry.custom ?? {})
    setCustom({ ...(entry.custom ?? {}) })
  }, [entry.id, entry.custom])

  // 外部变化（撤销 / 另一处保存）回灌；本地还有未落盘草稿时不覆盖
  useEffect(() => {
    const external = JSON.stringify(entry.custom ?? {})
    if (external === saved.current) return
    if (pending.current !== null || timer.current !== null) return
    saved.current = external
    setCustom({ ...(entry.custom ?? {}) })
  }, [entry.custom, entry.updatedAt])

  useEffect(() => flush, [flush])

  return { custom, change }
}

export function NoteAvatarBlock({ entry }: { entry: WorldEntry }) {
  const [value, setValue] = useState(entry.avatar ?? '')
  const write = useNoteWrite(entry.id)
  const save = (next: string): void => {
    setValue(next)
    write({ avatar: next })
  }
  return <AvatarBlock value={value} onChange={save} onRemove={() => save('')} />
}

export function NoteSummaryBlock({
  entry,
  component,
}: {
  entry: WorldEntry
  component: TemplateComponent
}) {
  const [value, setValue] = useState(entry.summary ?? '')
  const schedule = useNotePatch(entry.id)
  const showTitle = componentParam(component, 'title', true) !== false
  return (
    <SummaryBlock
      value={value}
      showTitle={showTitle}
      title={componentLabel(component) || '简介'}
      onChange={(next) => {
        setValue(next)
        schedule({ summary: next })
      }}
    />
  )
}

export function NoteImageBlock({
  entry,
  component,
}: {
  entry: WorldEntry
  component: TemplateComponent
}) {
  const [value, setValue] = useState(entry.image ?? '')
  const write = useNoteWrite(entry.id)
  const showTitle = componentParam(component, 'title', true) !== false
  const width = componentParam(component, 'width', 'full') === 'half' ? 'half' : 'full'
  const save = (next: string): void => {
    setValue(next)
    write({ image: next })
  }
  return (
    <ImageBlock
      value={value}
      onChange={save}
      onRemove={() => save('')}
      showTitle={showTitle}
      title={componentLabel(component) || '图片'}
      width={width}
    />
  )
}

/**
 * 雷达图（笔记宿主）：维度键 → `WorldEntry.custom` 的数值。
 * 自定义字段的显示名来自模板选中的基本信息组件；没有别名时退回键名本身。
 */
export function NoteRadarBlock({
  component,
  template,
  custom,
  onCustomChange,
  fieldLabels,
}: {
  component: TemplateComponent
  template: TemplateDoc
  custom: Record<string, string>
  onCustomChange: (next: Record<string, string>) => void
  fieldLabels?: Record<string, string>
}) {
  const { openSettings } = useSettingsTrigger()
  const dimensions = radarDimensionsOf(component).map((spec) => ({
    key: spec.field,
    label: radarDimensionLabel(spec, fieldLabels?.[spec.field]),
    raw: custom[spec.field] ?? '',
  }))

  const scale = Number(componentParam(component, 'scale', 10))
  return (
    <RadarBlock
      dimensions={dimensions}
      scale={Number.isFinite(scale) && scale > 0 ? scale : 10}
      defaultView={componentParam(component, 'view', 'chart') === 'table' ? 'table' : 'chart'}
      showTitle={componentParam(component, 'title', true) !== false}
      title={componentLabel(component) || '能力图'}
      onValueChange={(key, value) => onCustomChange({ ...custom, [key]: value })}
      onConfigure={() => openSettings('world', 'templates', template.id)}
    />
  )
}

export function NoteGalleryBlock({
  entry,
  component,
}: {
  entry: WorldEntry
  component: TemplateComponent
}) {
  const [images, setImages] = useState<GalleryImage[]>(entry.gallery ?? [])
  const write = useNoteWrite(entry.id)
  const showTitle = componentParam(component, 'title', true) !== false
  const mode = componentParam(component, 'mode', 'grid') === 'slider' ? 'slider' : 'grid'
  const columns = Math.min(6, Math.max(1, Number(componentParam(component, 'columns', 4)) || 4))

  const save = (next: GalleryImage[]): void => {
    setImages(next)
    write({ gallery: next })
  }

  return (
    <GalleryBlock
      images={images.map((image) => image.url)}
      showTitle={showTitle}
      title={componentLabel(component) || '画廊'}
      mode={mode}
      columns={columns}
      onAdd={(url) => save([...images, { url, caption: '' }])}
      onReplace={(index, url) =>
        save(images.map((image, at) => (at === index ? { ...image, url } : image)))
      }
      onRemove={(index) => save(images.filter((_, at) => at !== index))}
    />
  )
}

/**
 * 关系（笔记宿主）：层级 + 命名边 + 正文提及。
 *
 * - 层级（父 / 子）与正文提及是查询，只读
 * - 命名边存在 `WorldEntry.relations` 里，和角色 / 事件同一套边模型；
 *   添加直接落一条边，不再要求用户先回正文写 `[[`
 *
 * 同一个目标如果是命名边，正文那一行就不再重复显示「引用」。
 */
export function NoteRelationsBlock({
  entry,
  template,
  onNavigate,
  linkRows,
}: {
  entry: WorldEntry
  template: TemplateDoc
  onNavigate: (kind: RelationTargetKind, id: number) => void
  /** 已加载的词条列表：世界编辑器直接给，省一次全库扫描 */
  linkRows?: WorldEntry[]
}) {
  const links = useNoteLinks(entry.id, linkRows, entry.updatedAt)
  const block = useRelationsBlock(template)
  const [relations, setRelations] = useState<WorldRelation[]>(entry.relations ?? [])

  /** 已落盘的那份值：外部变化（撤销 / 另一处保存）时用来判断要不要回灌 */
  const savedRef = useRef(JSON.stringify(entry.relations ?? []))
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef<WorldRelation[] | null>(null)

  const write = useCallback(
    (next: WorldRelation[]) => {
      void updateEntry(entry.id, { relations: next })
        .then(() => {
          savedRef.current = JSON.stringify(next)
        })
        .catch((err: unknown) => {
          toast.error('关系保存失败', {
            description: err instanceof Error ? err.message : String(err),
          })
        })
    },
    [entry.id],
  )

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const pending = pendingRef.current
    pendingRef.current = null
    if (pending !== null) write(pending)
  }, [write])

  // 卸载 / 切条目时把还没落盘的改名补上
  useEffect(() => flush, [flush])

  /**
   * 外部值变化才回灌。自己刚写出去的那份（`savedRef`）不回灌，
   * 否则改名防抖还没落盘时，父级的任何一次刷新都会把输入顶掉。
   */
  const externalSignature = JSON.stringify(entry.relations ?? [])
  useEffect(() => {
    if (externalSignature === savedRef.current) return
    if (timerRef.current !== null || pendingRef.current !== null) return
    savedRef.current = externalSignature
    setRelations(entry.relations ?? [])
  }, [externalSignature, entry.relations])

  const persist = useCallback(
    (next: WorldRelation[], immediate: boolean) => {
      setRelations(next)
      pendingRef.current = next
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (immediate) {
        pendingRef.current = null
        write(next)
        return
      }
      // 关系名是逐字输入的：等 500ms 再落库，避免每个字一条写操作
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        const pending = pendingRef.current
        pendingRef.current = null
        if (pending !== null) write(pending)
      }, 500)
    },
    [write],
  )

  const resolveTarget = (relation: WorldRelation): { targetId?: number; name: string } => {
    const target =
      relation.targetId === undefined
        ? undefined
        : links.all.find((row) => row.id === relation.targetId)
    return { targetId: target?.id, name: target?.title ?? relation.name }
  }

  const categoryOf = (id: number | undefined): string | undefined => {
    if (id === undefined) return undefined
    return links.all.find((row) => row.id === id)?.category?.trim() || undefined
  }

  const manualRows: RelationRow[] = relations.map((relation, index) => {
    const target = resolveTarget(relation)
    return {
      key: `manual-${relation.targetId ?? relation.name}-${index}`,
      kind: 'world',
      targetId: target.targetId,
      name: target.name,
      kindLabel: categoryOf(target.targetId),
      relation: relation.relation,
      relationEditable: true,
      directional: true,
      defaultArrow: 'none',
      arrow: relation.arrow,
      color: relation.color,
      index,
    }
  })

  const factRows: RelationRow[] = [
    ...(links.parent
      ? [
          {
            key: `parent-${links.parent.id}`,
            kind: 'world' as const,
            targetId: links.parent.id,
            name: links.parent.title,
            kindLabel: categoryOf(links.parent.id),
            relation: '父词条',
            relationEditable: false,
            readonly: true,
          },
        ]
      : []),
    ...links.children.map((child) => ({
      key: `child-${child.id}`,
      kind: 'world' as const,
      targetId: child.id,
      name: child.title,
      kindLabel: categoryOf(child.id),
      relation: '子条目',
      relationEditable: false,
      readonly: true,
    })),
    ...links.outbound.map((link) => ({
      key: `ref-${link.id}`,
      kind: 'world' as const,
      targetId: link.id,
      name: link.title,
      kindLabel: categoryOf(link.id),
      relation: '引用',
      relationEditable: false,
      readonly: true,
    })),
  ]

  const inbound: RelationRow[] = [
    ...links.manualInbound.map((link) => ({
      key: `in-manual-${link.kind}-${link.id}-${link.index}`,
      kind: link.kind,
      targetId: link.id,
      name: link.name,
      kindLabel: link.kind === 'world' ? categoryOf(link.id) : undefined,
      relation: link.relation,
      relationEditable: false,
      directional: true,
      defaultArrow: 'none' as const,
      arrow: link.arrow,
      color: link.color,
      readonly: true,
    })),
    ...links.backlinks.map((link) => ({
      key: `in-ref-${link.id}`,
      kind: 'world' as const,
      targetId: link.id,
      name: link.title,
      kindLabel: categoryOf(link.id),
      relation: '引用',
      relationEditable: false,
      readonly: true,
    })),
  ]

  const candidates: RelationCandidate[] = links.all
    .filter(
      (row) =>
        row.id !== entry.id &&
        isCodexEntry(row) &&
        !relations.some((relation) => relation.targetId === row.id),
    )
    .map((row) => ({
      kind: 'world' as const,
      targetId: row.id,
      name: row.title,
      subtitle: row.category || undefined,
    }))

  const addRelation = (kind: RelationTargetKind, targetId: number): void => {
    if (kind !== 'world') return
    const target = links.all.find((row) => row.id === targetId)
    if (!target) return
    persist(
      [...relations, { targetId, name: target.title, relation: '' }],
      true,
    )
  }

  const removeRelation = (row: RelationRow): void => {
    if (row.index === undefined) return
    persist(
      relations.filter((_, index) => index !== row.index),
      true,
    )
  }

  const renameRelation = (row: RelationRow, value: string): void => {
    if (row.index === undefined) return
    persist(
      relations.map((relation, index) =>
        index === row.index ? { ...relation, relation: value } : relation,
      ),
      false,
    )
  }

  const setRelationArrow = (row: RelationRow, arrow: RelationArrow): void => {
    if (row.index === undefined) return
    persist(
      relations.map((relation, index) =>
        index === row.index ? { ...relation, arrow } : relation,
      ),
      true,
    )
  }

  return (
    <RelationsSection
      rows={[...manualRows, ...factRows]}
      inbound={inbound}
      candidates={candidates}
      presentation={block.presentation}
      showTitle={block.showTitle}
      title={block.title}
      onPresentationChange={block.canSwitch ? block.setPresentation : undefined}
      onAdd={addRelation}
      onRemove={removeRelation}
      onRename={renameRelation}
      onArrowChange={setRelationArrow}
      onNavigate={(kind, id) => onNavigate(kind, id)}
      selfName={entry.title}
    />
  )
}
