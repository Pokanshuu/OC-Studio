'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { toast } from 'sonner'
import type { WorldEntry } from '@/types'
import { saveEntryContent } from '../services'
import { syncReferenceLabels } from '@/lib/reference-sync'
import { hasWorldBody, loadBodyWithoutHistory, worldBodyOf } from '@/lib/world-body'
import { registerPendingSave } from '@/lib/pending-saves'
import { snapshotKey } from '@/lib/dirty'
import { editorContentOf } from '@/components/editor/editor-content'
import { notifyDataUpdated } from '@/lib/data-events'
import { useEditorDirty } from '@/components/layout/useEditorDirty'

/**
 * 待写草稿：内容与它的归属词条 id 绑在一起，避免切换词条时写错地方。
 */
interface PendingSave {
  entryId: number
  title: string
  /** Tiptap 文档对象（不再中途序列化成字符串，见 `lib/world-body.ts`） */
  doc: object
}

export type SavedEntryDraft = PendingSave & { updatedAt: number }

/**
 * 老库的 `content` 可能是纯文本 / Markdown 字符串（novel 早期版本就这么存）。
 * Tiptap 的 `setContent(string)` 会把它当 **HTML** —— 于是 `**` / `[[ ]]` 原样
 * 显示、段落塌成一条。这里先走一次 Markdown 解析，再灌进编辑器。
 */
function loadableBody(entry: WorldEntry): object | string {
  return editorContentOf(worldBodyOf(entry))
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 装载后的静默期：TipTap 的 `setContent` 会触发一次 update，不能把它当成用户编辑 */
const LOAD_SILENCE_MS = 300

/**
 * 词条正文与标题的「草稿 → 落库」管线。
 *
 * 三件事：编辑器实例里取 JSON；标题/正文变更合并成一次防抖写入（1s）；
 * 切换词条、页面卸载（beforeunload）、关窗 / 换库时把待写内容 flush 掉。
 *
 * **静默期不能吞掉用户输入**（2026-11-29，issue #15）：以前 300ms 里的
 * `handleContentChange` 直接 return，之后也不补一次调度；快速输入后立刻刷新
 * 就会「界面有、盘上没有」。现在静默期只记下「这里发生过输入」，结束时与
 * 已装载 / 已保存的文档比较，真的变了才补一次调度。
 *
 * 保存失败**向上抛出**（不再只写 console）：自动保存弹一次错误，离场屏障会拦住关闭 /
 * 换库。await 期间又攒下的新草稿会保留在 `pendingSaveRef` 里，由下一轮继续写。
 */
export function useWorldEntryDraft({
  selectedId,
  currentEntry,
  refresh,
  title,
  setTitle,
}: {
  selectedId: number | null
  currentEntry: WorldEntry | undefined
  refresh: (saved: SavedEntryDraft) => void
  title: string
  setTitle: (value: string) => void
}) {
  const editorRef = useRef<Editor | null>(null)
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 自动保存失败后停手，等用户再次编辑 / 显式保存再试（避免每秒撞同一个错） */
  const saveFailedRef = useRef(false)
  // 待写内容连同「它属于哪条词条」一起存：写入目标只认这里记的 id，
  // 不认 selectedIdRef —— 后者在 await 期间可能已经被用户切走，会张冠李戴。
  const pendingSaveRef = useRef<PendingSave | null>(null)
  const selectedIdRef = useRef<number | null>(null)
  const saveEnabledRef = useRef(false)
  const currentEntryRef = useRef<WorldEntry | undefined>(undefined)
  /** 当前标题；离场 flush / 静默期结束时用它，不依赖调用那一刻的闭包 */
  const titleRef = useRef(title)
  /** 最近一次确认写入（或从磁盘装载）的标题与正文签名：判断「真的变了」的基线 */
  const savedTitleRef = useRef('')
  const savedDocRef = useRef('')
  /** 串行链：同一时刻只允许一次词条写入，否则后完成的旧草稿会盖掉新草稿 */
  const saveChainRef = useRef<Promise<void>>(Promise.resolve())
  /** 草稿层状态：状态栏 / 离场守卫要看它，不能只看落盘队列 */
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  /**
   * 最近几次**自己**写进库里的正文签名（按词条 id 分组）。
   *
   * 保存成功后会 `refresh()`，查询回传的就是刚提交的这一版。它既不是外部编辑，
   * 也不该把 await 期间用户继续输入的内容灌回去 —— 必须能认出来并跳过。
   * 保留最近几次而不是只留一次：连续保存两次时，查询可能先回传较旧的那一版。
   */
  const ownSaveEchoRef = useRef<{ entryId: number | null; keys: { key: string; updatedAt?: number }[] }>({
    entryId: null,
    keys: [],
  })
  /** 编辑器里当前装载的是哪条词条 —— 换条目时必须装载，不能被“自己的回执”挡住 */
  const editorEntryIdRef = useRef<number | null>(null)
  /**
   * 上一次**已经广播过**的标题。
   *
   * 词条名会出现在别处（地图锚点标签、相册来源、关系图节点）。标题输入框每敲一个字都会
   * 触发防抖保存 —— 不能每个字都广播（相册要扫全库），所以在**保存落地之后**比一次：
   * 标题真的变了才广播，一次改名只播一次。
   */
  const broadcastTitleRef = useRef<string | null>(null)

  useEffect(() => { selectedIdRef.current = selectedId }, [selectedId])
  useEffect(() => { currentEntryRef.current = currentEntry }, [currentEntry])
  useEffect(() => { titleRef.current = title }, [title])
  /**
   * 切换词条时把「已广播的标题」对齐到盘上/库里的当前标题 ——
   * 否则打开一篇没改名字的笔记、只动了正文，保存时也会因为 ref 是 null 而广播一次，
   * 相册就要白扫一遍全库。
   */
  useEffect(() => {
    broadcastTitleRef.current = currentEntry?.title ?? null
  }, [currentEntry?.id, currentEntry?.title])

  const rememberOwnSave = useCallback((entryId: number, body: unknown, updatedAt?: number) => {
    const store = ownSaveEchoRef.current
    if (store.entryId !== entryId) {
      store.entryId = entryId
      store.keys = []
    }
    const key = snapshotKey(body)
    store.keys = [...store.keys.filter((item) => item.key !== key || item.updatedAt !== updatedAt), { key, updatedAt }].slice(-8)
  }, [])

  const isOwnSaveEcho = useCallback((entryId: number, body: unknown, updatedAt: number): boolean => {
    const store = ownSaveEchoRef.current
    if (store.entryId !== entryId) return false
    const key = snapshotKey(body)
    const index = store.keys.findIndex((item) => item.key === key &&
      (item.updatedAt === undefined || item.updatedAt === updatedAt))
    if (index < 0) return false
    // Older adapters without revision receipts get a one-use acknowledgement.
    if (store.keys[index].updatedAt === undefined) store.keys.splice(index, 1)
    return true
  }, [])

  /** 把编辑器此刻的内容记成待写草稿；标题 / 正文都没变则什么都不做 */
  const captureCurrentDraft = useCallback((titleOverride?: string): boolean => {
    const editor = editorRef.current
    const entryId = selectedIdRef.current
    if (!editor || entryId == null) return false
    const nextTitle = titleOverride ?? titleRef.current
    const doc = editor.getJSON()
    if (snapshotKey(doc) === savedDocRef.current && nextTitle === savedTitleRef.current) return false
    saveFailedRef.current = false
    pendingSaveRef.current = { entryId, title: nextTitle, doc }
    setDirty(true)
    return true
  }, [])

  const runFlush = useCallback(async () => {
    const pending = pendingSaveRef.current
    if (!pending) return
    // 失败先给一句回执再向上抛：调用方（自动保存 / 切换词条 / 离场屏障）必须知道
    // 它没写进去，而用户也不能只看到「点了没反应」。
    let synced: Record<string, unknown>
    let receipt: { updatedAt: number } | undefined
    setSaving(true)
    try {
      synced = await syncReferenceLabels(pending.doc as Record<string, unknown>)
      receipt = await saveEntryContent(pending.entryId, pending.title, synced)
    } catch (error) {
      setSaving(false)
      saveFailedRef.current = true
      toast.error('保存失败', { description: errorText(error) })
      throw error
    }
    saveFailedRef.current = false
    // 期间若又攒了新草稿就保留它 —— 只清掉刚刚确认提交的这一版
    if (pendingSaveRef.current === pending) pendingSaveRef.current = null
    savedTitleRef.current = pending.title
    // 编辑器基线用**提交的那一版**（`pending.doc`），不是 `synced`：
    // `syncReferenceLabels` 可能改写引用标签，编辑器里并没有这份改写，拿它当基线
    // 会永远「编辑器与基线不同」→ 无限重存。磁盘那边自己按 `synced` 落。
    savedDocRef.current = snapshotKey(pending.doc)
    // 记下“这一版是我自己写的”：refresh 回传时据此跳过回灌
    rememberOwnSave(pending.entryId, synced, receipt?.updatedAt)
    // 名字变了才广播（每次保存最多一次）：地图 / 相册 / 关系图上的旧名要跟着换
    if (broadcastTitleRef.current !== pending.title) {
      broadcastTitleRef.current = pending.title
      notifyDataUpdated()
    }
    const editor = editorRef.current
    const editorChanged =
      editor !== null &&
      selectedIdRef.current === pending.entryId &&
      snapshotKey(editor.getJSON()) !== savedDocRef.current
    const titleChanged =
      selectedIdRef.current === pending.entryId && titleRef.current !== savedTitleRef.current
    if (pendingSaveRef.current === null && !editorChanged && !titleChanged) {
      setDirty(false)
    } else {
      // 保存 await 期间用户又输入了：把新内容排进下一轮，别让状态栏回到「已保存」
      setDirty(true)
      if (editor !== null && selectedIdRef.current === pending.entryId) {
        pendingSaveRef.current = {
          entryId: pending.entryId,
          title: titleRef.current,
          doc: editor.getJSON(),
        }
      }
    }
    setSaving(false)
    refresh({ ...pending, doc: synced, updatedAt: receipt?.updatedAt ?? Date.now() })
  }, [refresh, rememberOwnSave])

  /**
   * 串行执行一次 flush（没有待写内容时是空操作）。
   *
   * 先把编辑器**此刻**的内容收进草稿：切换词条 / 返回列表只调 `flushSave()`，
   * 静默期里打的字不在 `pendingSaveRef` 里，不补这一步就会跟着旧条目一起丢。
   */
  const flushSave = useCallback((): Promise<void> => {
    captureCurrentDraft()
    const next = saveChainRef.current.then(runFlush, runFlush)
    saveChainRef.current = next.then(
      () => undefined,
      () => undefined,
    )
    /**
     * 有些调用点只 `void flushSave()`（切词条、卸载兜底）。给这个 Promise 挂一个空的
     * 拒绝处理器，避免「保存失败」变成 unhandled rejection；`await flushSave()` 的
     * 调用方与离场屏障仍然会拿到 rejection（挂处理器不会改变 Promise 本身的结果）。
     */
    next.catch(() => {})
    return next
  }, [captureCurrentDraft, runFlush])

  /**
   * 静默期结束：如果编辑器里已经和「已装载 / 已保存」不一样，补一次调度。
   *
   * 这是 issue #15 的核心修复：以前静默期里的输入直接 return，既不进 pending，
   * 也没有任何后续比较 —— 状态栏永远等不到这次改动。
   */
  const finishSilence = useCallback(() => {
    saveEnabledRef.current = true
    captureCurrentDraft()
  }, [captureCurrentDraft])

  const beginSilence = useCallback(() => {
    saveEnabledRef.current = false
    if (silenceTimerRef.current !== null) clearTimeout(silenceTimerRef.current)
    silenceTimerRef.current = setTimeout(() => {
      silenceTimerRef.current = null
      finishSilence()
    }, LOAD_SILENCE_MS)
  }, [finishSilence])

  /** 把「这一版是盘上的」记为基线；装载 / 外部改动 / 自己保存后都走这里 */
  const markSaved = useCallback((nextTitle: string, doc: unknown) => {
    savedTitleRef.current = nextTitle
    savedDocRef.current = snapshotKey(doc)
  }, [])

  /** 离场屏障：一直写到没有新草稿为止；失败或追不上就抛错，拦住关闭 / 换库 */
  const flushForExit = useCallback(async (): Promise<void> => {
    for (let round = 0; round < 5; round += 1) {
      // 静默期 / 防抖窗口里的内容不在 pending 里，先把编辑器此刻的状态收进来
      captureCurrentDraft()
      await flushSave()
      const editor = editorRef.current
      const stillDifferent =
        selectedIdRef.current !== null && editor !== null &&
        (snapshotKey(editor.getJSON()) !== savedDocRef.current || titleRef.current !== savedTitleRef.current)
      if (pendingSaveRef.current === null && !stillDifferent) return
    }
    throw new Error('词条正文仍有未保存的改动')
  }, [captureCurrentDraft, flushSave])

  /**
   * 停手 1s 自动落地。与实体表单的 `useAutoSave` 同一条节奏：
   * dirty 期间排一个计时器，保存成功后 dirty 归零就自然取消；失败则停在
   * `saveFailedRef`，等用户下一次编辑或显式保存再重试（避免每秒撞同一个错）。
   */
  useEffect(() => {
    if (!dirty || saving || saveFailedRef.current) return
    const timer = setTimeout(() => {
      void flushSave().catch(() => undefined)
    }, 1000)
    return () => clearTimeout(timer)
  }, [dirty, saving, flushSave])

  const scheduleSave = useCallback((newTitle: string, json: object) => {
    const entryId = selectedIdRef.current
    if (entryId == null) return
    saveFailedRef.current = false
    pendingSaveRef.current = { entryId, title: newTitle, doc: json }
    setDirty(true)
  }, [])

  // 关窗 / 换库流程会 await 这里：防抖窗口里的内容不会被计时器带走
  useEffect(() => registerPendingSave(flushForExit), [flushForExit])

  const handleContentChange = useCallback((_html: string) => {
    const editor = editorRef.current
    if (!editor) return
    const json = editor.getJSON()
    if (!saveEnabledRef.current) {
      // 装载静默期：不立刻写，但结束时会拿这份内容和基线比较（见 `finishSilence`）
      return
    }
    scheduleSave(titleRef.current, json)
  }, [scheduleSave])

  const changeTitle = useCallback((newTitle: string) => {
    setTitle(newTitle)
    titleRef.current = newTitle
    if (!saveEnabledRef.current) {
      // 静默期里改名：记下即可，静默期结束会补一次（标题本身仍要写进文件）
      setDirty(true)
      return
    }
    if (editorRef.current) {
      scheduleSave(newTitle, editorRef.current.getJSON())
    } else {
      // 编辑器还没 ready：先把标题记成脏，ready 后 `finishSilence` 会补
      setDirty(true)
    }
  }, [scheduleSave, setTitle])

  const handleTitleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    changeTitle(e.target.value)
  }, [changeTitle])

  const handleEditorReady = useCallback((editor: Editor) => {
    editorRef.current = editor
    const entry = currentEntryRef.current
    if (entry && entry.id === selectedIdRef.current) {
      editorEntryIdRef.current = entry.id
      const body = hasWorldBody(entry) ? loadableBody(entry) : ''
      loadBodyWithoutHistory(editor, body)
      markSaved(entry.title, editor.getJSON())
      beginSilence()
    } else {
      saveEnabledRef.current = false
    }
  }, [beginSilence, markSaved])

  /**
   * 外部数据到达：把当前词条正文灌进编辑器（同样有一段静默期）。
   *
   * 三种情况必须分开，不能一律 `setContent`：
   * 1. **自己的保存回读**：刚提交的那一版由 `refresh()` 回传，跳过 —— 否则 await 期间
   *    用户继续输入的新内容会被旧版本盖掉（Q04）。
   * 2. **换条目**：必须装载目标词条，不能被“自己的回执”或旧条目的脏草稿挡住。
   * 3. **真正的外部修改**：本地没有未保存草稿时采纳；有脏草稿时保留本地内容，
   *    不能把用户正在写的东西回灌成旧版本。
   */
  useEffect(() => {
    const editor = editorRef.current
    if (!currentEntry || !editor || currentEntry.id !== selectedId) return

    const incoming = loadableBody(currentEntry)
    const switchedEntry = editorEntryIdRef.current !== currentEntry.id

    if (switchedEntry) {
      // 换到一条还有未保存草稿的词条：先显示草稿本身，不能被查询里的旧版本回灌
      const pending = pendingSaveRef.current
      editorEntryIdRef.current = currentEntry.id
      if (pending !== null && pending.entryId === currentEntry.id) {
        loadBodyWithoutHistory(editor, pending.doc)
        savedTitleRef.current = currentEntry.title
        savedDocRef.current = snapshotKey(incoming)
        setDirty(true)
      } else {
        loadBodyWithoutHistory(editor, incoming)
        markSaved(currentEntry.title, editor.getJSON())
        setDirty(false)
      }
      beginSilence()
      return
    }

    // 自己刚保存的那一版：不是外部编辑，跳过
    if (isOwnSaveEcho(currentEntry.id, incoming, currentEntry.updatedAt)) return
    // 本地还有这条词条的未保存草稿：外部版本不能覆盖
    const pending = pendingSaveRef.current
    if (pending !== null && pending.entryId === currentEntry.id) return
    // 正文没有变化（只换了标题 / 其它字段）：不做一次无意义的 setContent
    if (snapshotKey(editor.getJSON()) === snapshotKey(incoming)) {
      // 标题可能被外部改了：更新基线，避免下一次保存把旧标题写回去
      savedTitleRef.current = currentEntry.title
      return
    }

    editorEntryIdRef.current = currentEntry.id
    loadBodyWithoutHistory(editor, incoming)
    markSaved(currentEntry.title, editor.getJSON())
    setDirty(false)
    beginSilence()
  }, [beginSilence, currentEntry, isOwnSaveEcho, markSaved, selectedId])

  // 关页面前尽量落库（此时不能 await，只能尽力而为）
  useEffect(() => {
    const handler = () => {
      captureCurrentDraft()
      if (pendingSaveRef.current === null) return
      void flushSave().catch((err) => {
        console.error(`[WorldLayout] beforeunload 保存失败:`, err)
      })
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [captureCurrentDraft, flushSave])

  useEffect(() => {
    return () => {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
    }
  }, [])

  // 全局状态栏：草稿层也要报 dirty，不能等落盘队列（还真没进队列）才变
  useEditorDirty(
    'world',
    selectedId ?? 0,
    selectedId !== null && dirty,
    saving,
    dirty ? '词条标题 / 正文尚未写入笔记库' : undefined,
  )

  return { handleContentChange, handleTitleChange, handleEditorReady, changeTitle, flushSave, flushForExit, selectedIdRef }
}
