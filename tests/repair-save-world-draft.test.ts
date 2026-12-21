import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Editor } from '@tiptap/core'
import type { WorldEntry } from '@/types'

/**
 * 词条草稿的正式回归（F03 草稿侧 / F04 的正文修订契约）。
 *
 * 重点不是「正常保存一次」，而是：
 * - 保存失败必须向上传递（离场屏障能拦住关闭 / 换库），草稿不能丢；
 * - await 期间又输入的新草稿要保留，下一轮继续写；
 * - 写入串行，旧草稿不能覆盖新草稿。
 */

const mocks = vi.hoisted(() => ({
  saveEntryContent: vi.fn(),
  syncReferenceLabels: vi.fn(async (doc: unknown) => doc),
  notifyDataUpdated: vi.fn(),
  bodyDocFromMarkdown: vi.fn(() => ({ type: 'doc', content: [] })),
}))

vi.mock('@/features/world/services', () => ({
  saveEntryContent: mocks.saveEntryContent,
}))
vi.mock('@/lib/reference-sync', () => ({
  syncReferenceLabels: mocks.syncReferenceLabels,
}))
vi.mock('@/lib/vault/write-body', () => ({
  bodyDocFromMarkdown: mocks.bodyDocFromMarkdown,
}))
vi.mock('@/lib/data-events', () => ({
  notifyDataUpdated: mocks.notifyDataUpdated,
}))

import { useChapterDraft } from '@/features/novel/useChapterDraft'
import { useWorldEntryDraft } from '@/features/world/hooks/useWorldEntryDraft'
import { flushPendingSaves, PendingSaveError } from '@/lib/pending-saves'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function entryFixture(): WorldEntry {
  return {
    id: 1,
    title: '测试词条',
    content: '',
    document: { type: 'doc', content: [] },
    category: '',
    parentId: null,
    order: 0,
    isConcept: false,
    relations: [],
    references: [],
    tags: [],
    createdAt: 1,
    updatedAt: 1,
    deleted: false,
    _syncStatus: 'synced',
    _lastModified: 1,
  }
}

function docA(): Record<string, unknown> {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }
}

function docB(): Record<string, unknown> {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] }
}

interface Draft {
  handleContentChange: (html: string) => void
  handleTitleChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  handleEditorReady: (editor: Editor) => void
  flushSave: () => Promise<void>
}

function fakeEditor(getJson: () => Record<string, unknown>) {
  const chain = {
    setContent: () => chain,
    command: () => chain,
    run: () => true,
  }
  return {
    getJSON: getJson,
    chain: () => chain,
  } as unknown as Editor
}

let root: Root | null = null
let container: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.saveEntryContent.mockResolvedValue(undefined)
})

afterEach(async () => {
  if (root !== null) {
    await act(async () => {
      root?.unmount()
    })
  }
  root = null
  container?.remove()
  container = null
  vi.useRealTimers()
})

async function mountDraft(onReady: (draft: Draft) => void, settle = true): Promise<void> {
  let draft: Draft | null = null
  const refresh = vi.fn()
  function Probe() {
    const [title, setTitle] = React.useState('测试词条')
    draft = useWorldEntryDraft({
      selectedId: 1,
      currentEntry: entryFixture(),
      refresh,
      title,
      setTitle,
    }) as unknown as Draft
    return null
  }

  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(React.createElement(Probe))
  })
  if (draft === null) throw new Error('draft 未挂载')
  if (settle) {
    await act(async () => {
      // 装载后有 300ms 静默期（防「刚 setContent 就被当成用户编辑」）
      await vi.advanceTimersByTimeAsync(400)
    })
  }
  onReady(draft)
}

describe('useWorldEntryDraft', () => {
  test('保存失败向上传递，草稿保留；重试成功后才清掉', async () => {
    let draft: Draft | null = null
    mocks.saveEntryContent.mockRejectedValue(new Error('词条写盘失败'))
    const current = docA()

    await mountDraft((value) => {
      draft = value
    })
    const editor = fakeEditor(() => current)
    await act(async () => {
      draft?.handleEditorReady(editor)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    await act(async () => {
      draft?.handleContentChange('<p>A</p>')
    })

    let failure: unknown
    await act(async () => {
      failure = await draft?.flushSave().catch((reason: unknown) => reason)
    })
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toContain('词条写盘失败')

    // 离场屏障也必须看到这次失败（不能吞掉）
    let barrierError: unknown
    await act(async () => {
      barrierError = await flushPendingSaves().catch((reason: unknown) => reason)
    })
    expect(barrierError).toBeInstanceOf(PendingSaveError)

    // 故障解除后，同一份草稿可以原样重试
    mocks.saveEntryContent.mockResolvedValue(undefined)
    await act(async () => {
      await flushPendingSaves()
    })
    expect(mocks.saveEntryContent.mock.calls.length).toBeGreaterThanOrEqual(3)
    const lastCall = mocks.saveEntryContent.mock.calls.at(-1)
    expect(lastCall?.[2]).toEqual(docA())
  })

  test('装载静默期里的输入不会被吞掉：静默期结束补一次保存', async () => {
    let draft: Draft | null = null
    let current: Record<string, unknown> = { type: 'doc', content: [] }

    // 不推进 400ms：编辑器 ready 后仍处在静默期
    await mountDraft((value) => {
      draft = value
    }, false)

    const editor = fakeEditor(() => current)
    await act(async () => {
      draft?.handleEditorReady(editor)
    })
    // 用户在静默期里输入：此时不能立刻写，但静默期结束必须补上
    current = docB()
    await act(async () => {
      draft?.handleContentChange('<p>B</p>')
    })
    expect(mocks.saveEntryContent).not.toHaveBeenCalled()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })

    expect(mocks.saveEntryContent).toHaveBeenCalledTimes(1)
    expect(mocks.saveEntryContent.mock.calls[0]?.[2]).toEqual(docB())
  })

  test('await 期间的新草稿保留，下一轮写入新版本（旧版本不会覆盖新版本）', async () => {
    let draft: Draft | null = null
    let current = docA()
    let release: () => void = () => {}

    await mountDraft((value) => {
      draft = value
    })
    const editor = fakeEditor(() => current)
    await act(async () => {
      draft?.handleEditorReady(editor)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    await act(async () => {
      draft?.handleContentChange('<p>A</p>')
    })

    mocks.saveEntryContent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )

    let first: Promise<void> = Promise.resolve()
    await act(async () => {
      first = draft?.flushSave() ?? Promise.resolve()
      await Promise.resolve()
    })

    // 第一次写入还没结束，用户继续输入 B
    current = docB()
    await act(async () => {
      draft?.handleContentChange('<p>B</p>')
    })

    await act(async () => {
      release()
      await first
    })

    // B 仍然是待写草稿，不能被 A 的成功回执清掉
    await act(async () => {
      await draft?.flushSave()
    })

    expect(mocks.saveEntryContent).toHaveBeenCalledTimes(2)
    expect(mocks.saveEntryContent.mock.calls[0]?.[2]).toEqual(docA())
    expect(mocks.saveEntryContent.mock.calls[1]?.[2]).toEqual(docB())
  })
})

describe('小说章节标题', () => {
  async function mountBook() {
    let draft!: ReturnType<typeof useChapterDraft>
    let select!: (id: number) => void
    let reload!: () => void
    function Probe() {
      const [rows, setRows] = React.useState<WorldEntry[]>([
        { ...entryFixture(), title: '第一章', document: docA() },
        { ...entryFixture(), id: 2, title: '第二章', document: docB() },
      ])
      const [index, setIndex] = React.useState(0)
      select = (id) => setIndex(id - 1)
      reload = () => setRows((previous) => structuredClone(previous))
      draft = useChapterDraft(rows[index] ?? null, setRows)
      return null
    }
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => { root?.render(React.createElement(Probe)) })
    await act(async () => { draft.handleEditorReady(fakeEditor(docA)) })
    return { draft: () => draft, select, reload }
  }

  test('删除最后一章后，离场检查不再拿旧编辑器与空标题比较', async () => {
    const book = await mountBook()
    await act(async () => { book.select(0) })
    await act(async () => { await book.draft().flushForExit() })
    expect(mocks.saveEntryContent).not.toHaveBeenCalled()
  })

  test('大纲刷新和较早的保存回执都不能覆盖完整章名；切章前写完最后一版', async () => {
    const book = await mountBook()
    let release!: () => void
    mocks.saveEntryContent.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve }))
    let leaving!: Promise<void>
    await act(async () => {
      book.draft().changeTitle('雨')
      leaving = book.draft().flushForExit()
    })
    await act(async () => { book.draft().changeTitle('雨夜来客') })
    await act(async () => { book.reload() })
    expect(book.draft().chapterTitle).toBe('雨夜来客')
    await act(async () => { release(); await leaving })
    expect(mocks.saveEntryContent.mock.calls).toEqual([[1, '雨', docA()], [1, '雨夜来客', docA()]])
    expect(book.draft().chapterTitle).toBe('雨夜来客')
  })

  test('标题框失焦后立即切章、目录改名再切回，两章各自保留名字和正文', async () => {
    const book = await mountBook()
    await act(async () => {
      book.draft().handleTitleChange({ target: { value: '初遇' } } as React.ChangeEvent<HTMLInputElement>)
      await Promise.all([book.draft().flushSave(), book.draft().flushForExit()])
      book.select(2)
    })
    expect(book.draft().chapterTitle).toBe('第二章')
    await act(async () => { book.draft().handleEditorReady(fakeEditor(docB)) })
    await act(async () => {
      book.draft().changeTitle('重逢')
      await book.draft().flushForExit()
      book.select(1)
    })
    expect(book.draft().chapterTitle).toBe('初遇')
    await act(async () => { book.draft().handleEditorReady(fakeEditor(docA)) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
    expect(mocks.saveEntryContent.mock.calls).toEqual([[1, '初遇', docA()], [2, '重逢', docB()]])
  })
})
