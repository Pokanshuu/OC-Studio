'use client'

import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import { useWorldEntryDraft, type SavedEntryDraft } from '@/features/world/hooks/useWorldEntryDraft'
import { worldBodyPatch } from '@/lib/world-body'
import type { WorldEntry } from '@/types'

export function useChapterDraft(
  selected: WorldEntry | null,
  setEntries: Dispatch<SetStateAction<WorldEntry[]>>,
) {
  // 只把正在输入的名字单独存下来。切章当帧就读目标章的名字，不等 effect 补齐。
  const [editing, setEditing] = useState<{ id: number; title: string } | null>(null)
  const selectedId = selected?.id ?? null
  const chapterTitle = editing && editing.id === selectedId ? editing.title : selected?.title ?? ''
  const setTitle = useCallback((title: string) => {
    if (selectedId !== null) setEditing({ id: selectedId, title })
  }, [selectedId])

  // 直接合入已提交的版本，快速切回时不必等整本书重读。旧回执不能清掉后来输入的标题。
  const refresh = useCallback((saved: SavedEntryDraft) => {
    const { entryId, title, doc, updatedAt } = saved
    setEntries((rows) => rows.map((row) => row.id === entryId
      ? { ...row, title, ...worldBodyPatch(doc), updatedAt }
      : row))
    setEditing((draft) => draft?.id === entryId && draft.title === title ? null : draft)
  }, [setEntries])

  const draft = useWorldEntryDraft({
    selectedId, currentEntry: selected ?? undefined, refresh, title: chapterTitle, setTitle,
  })
  return { ...draft, chapterTitle }
}
