'use client'

import { useDelayedFlag } from '@/lib/use-delayed-flag'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Save } from 'lucide-react'
import type { Editor } from '@tiptap/core'
import { EntityDocumentBody } from '@/components/editor/EntityDocumentBody'
import { EditorBodyPane } from '@/components/editor/EditorBodyPane'
import { EditorSplitPane } from '@/components/editor/EditorSplitPane'
import { EntityEditorShell } from '@/components/shared/EntityEditorShell'
import { TalkToAgentButton } from '@/components/shared/TalkToAgentButton'
import type { Character } from '@/types'
import { EntityHistoryButton } from '@/features/vault'
import { EntityExportButton } from '@/components/shared/EntityExportButton'
import { useEditorLayout } from '@/lib/use-editor-layout'
import { useDevice } from '@/lib/use-device'
import { legacyBodySections, type LegacyBodySections } from '@/lib/body-content'
import type { CharacterFormData } from '../types'
import { useCharacter, useUpdateCharacter } from '../hooks/useCharacters'
import { useCharacterForm } from '../hooks/useCharacterForm'
import { CharacterEditorList } from './CharacterEditorList'
import { CharacterFrontmatter } from './CharacterFrontmatter'
import { BTN_PRIMARY, BTN_QUIET, CENTER_STATE } from '@/lib/ui-tokens'

interface CharacterEditorProps {
  editCharacterId: number
  onBack: () => void
  onCreate?: () => void
  onNavigateToCharacter?: (id: number) => void
  onNavigateToCountry?: (id: number) => void
  /** 关系里的「相关笔记」 */
  onNavigateToWorld?: (id: number) => void
  onMentionClick?: (id: string, entityType?: string) => void
  onCharacterCount?: (count: number) => void
  onWikiLinkClick?: (id: string) => void
}

/**
 * 角色编辑器。
 *
 * **外壳与左列表不随 `character.id` 重挂**（2026-11-29）：以前整个编辑器按 id 加
 * `key`，在左列表点另一个角色时连列表本身一起卸载 —— 搜索词、分组折叠、滚动位置
 * 全部归零，角色一多就表现为「左边目录整个刷新」。现在只有真正持有表单状态的
 * `CharacterEditorSession` 按 id 重挂：壳与列表留在原处，会话通过 Portal 把
 * 保存 / 历史 / 导出按钮投进壳的页头槽位。
 */
export function CharacterEditor({
  editCharacterId,
  onBack,
  onCreate,
  onNavigateToCharacter,
  onNavigateToCountry,
  onNavigateToWorld,
  onMentionClick,
  onCharacterCount,
  onWikiLinkClick,
}: CharacterEditorProps) {
  const { character, loading, error, refresh } = useCharacter(editCharacterId)
  const { updateCharacter } = useUpdateCharacter()

  useEffect(() => {
    refresh()
  }, [editCharacterId, refresh])

  // 加载态不闪：200ms 内什么都不画，超过才显示「加载中…」
  const showLoading = useDelayedFlag(loading)
  if (loading) {
    return showLoading ? (
      <div className="flex h-full items-center justify-center">
        <span className="text-ui text-ink-faint">加载中…</span>
      </div>
    ) : null
  }

  if (error) {
    return (
      <div className={CENTER_STATE}>
        <span className="text-body leading-5 text-error">{error}</span>
        <button onClick={onBack} className={BTN_QUIET}>返回</button>
      </div>
    )
  }

  if (!character) {
    return (
      <div className={CENTER_STATE}>
        <span className="text-body leading-5 text-ink-muted">角色不存在</span>
        <button onClick={onBack} className={BTN_QUIET}>返回</button>
      </div>
    )
  }

  return (
    <CharacterEditorWorkspace
      character={character}
      onBack={onBack}
      onCreate={onCreate}
      onNavigateToCharacter={onNavigateToCharacter}
      onNavigateToCountry={onNavigateToCountry}
      onNavigateToWorld={onNavigateToWorld}
      onMentionClick={onMentionClick}
      onCharacterCount={onCharacterCount}
      onWikiLinkClick={onWikiLinkClick}
      onSave={async (id, data) => {
        await updateCharacter(id, data)
      }}
    />
  )
}

interface CharacterEditorWorkspaceProps {
  character: Character
  onBack: () => void
  onCreate?: () => void
  onSave: (id: number, data: Partial<CharacterFormData>) => Promise<void>
  onNavigateToCharacter?: (id: number) => void
  onNavigateToCountry?: (id: number) => void
  onNavigateToWorld?: (id: number) => void
  onMentionClick?: (id: string, entityType?: string) => void
  onCharacterCount?: (count: number) => void
  onWikiLinkClick?: (id: string) => void
}

/**
 * 稳定的壳：左列表、收起状态、页头槽位、正文编辑器实例都在这里，
 * 只有会话（表单状态 + 正文）按角色 id 重挂。
 */
function CharacterEditorWorkspace({
  character,
  onBack,
  onCreate,
  onSave,
  onNavigateToCharacter,
  onNavigateToCountry,
  onNavigateToWorld,
  onMentionClick,
  onCharacterCount,
  onWikiLinkClick,
}: CharacterEditorWorkspaceProps) {
  const { isMobile } = useDevice()
  const [listOpen, setListOpen] = useState(!isMobile)
  /**
   * 正文编辑器实例连同「它属于哪个角色」一起存：切角色时旧实例的清理 callback
   * 可能晚一拍，单存 `Editor` 会让新会话短暂拿到已经销毁的实例。
   */
  const [bodyEditor, setBodyEditor] = useState<{ characterId: number; editor: Editor } | null>(null)
  const activeBodyEditor = bodyEditor !== null && bodyEditor.characterId === character.id ? bodyEditor.editor : null
  const handleBodyEditor = useCallback(
    (editor: Editor | null) => {
      const ownerId = character.id
      setBodyEditor((previous) => {
        // 旧会话卸载时的 null 只清自己那条，不能把新会话刚挂上的实例摘掉
        if (editor === null) return previous?.characterId === ownerId ? null : previous
        return { characterId: ownerId, editor }
      })
    },
    [character.id],
  )
  /** Portal 的目标：`EntityEditorShell` 页头右侧的容器 */
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null)

  return (
    <EntityEditorShell
      title="编辑角色"
      onBack={onBack}
      listOpen={listOpen}
      onToggleList={() => setListOpen((open) => !open)}
      list={
        <CharacterEditorList
          currentId={character.id}
          onSelect={onNavigateToCharacter}
          onCollapse={() => setListOpen(false)}
          onCreate={onCreate}
        />
      }
      editor={activeBodyEditor}
      headerRight={<div ref={setActionsHost} className="flex items-center gap-1" />}
    >
      <CharacterEditorSession
        key={character.id}
        character={character}
        actionsHost={actionsHost}
        bodyEditor={activeBodyEditor}
        onBodyEditor={handleBodyEditor}
        onSave={onSave}
        onNavigateToCharacter={onNavigateToCharacter}
        onNavigateToCountry={onNavigateToCountry}
        onNavigateToWorld={onNavigateToWorld}
        onMentionClick={onMentionClick}
        onCharacterCount={onCharacterCount}
        onWikiLinkClick={onWikiLinkClick}
      />
    </EntityEditorShell>
  )
}

function CharacterEditorSession({
  character,
  actionsHost,
  bodyEditor,
  onBodyEditor,
  onSave,
  onNavigateToCharacter,
  onNavigateToCountry,
  onNavigateToWorld,
  onMentionClick,
  onCharacterCount,
  onWikiLinkClick,
}: Omit<CharacterEditorWorkspaceProps, 'onBack' | 'onCreate'> & {
  actionsHost: HTMLDivElement | null
  bodyEditor: Editor | null
  onBodyEditor: (editor: Editor | null) => void
}) {
  const form = useCharacterForm(character, onSave)
  const { handleSave, docDirty } = form
  const desiredLayout = useEditorLayout()
  const [layout, setLayout] = useState<'multi' | 'full'>(desiredLayout)

  // 会话重挂时先把旧 TipTap 实例从页头工具条上摘掉，等新实例 ready 再挂回去
  useEffect(() => {
    return () => onBodyEditor(null)
  }, [onBodyEditor])

  // 保存函数身份会随表单变化；用 ref 拿最新值，避免 auto-save effect 被反复触发。
  const saveRef = useRef(handleSave)
  useEffect(() => {
    saveRef.current = handleSave
  }, [handleSave])

  // 布局实时跟随设置/窗口；正文有未保存改动时先自动保存，再切布局（切布局会重挂 TipTap）。
  useEffect(() => {
    if (desiredLayout === layout) return
    if (!docDirty) {
      // 布局是设置/窗口的派生状态。
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLayout(desiredLayout)
      return
    }
    let cancelled = false
    void saveRef.current().then(() => {
      if (!cancelled) setLayout(desiredLayout)
    })
    return () => {
      cancelled = true
    }
  }, [desiredLayout, layout, docDirty])

  const headerActions = (
    <>
      <TalkToAgentButton
        kind="character"
        id={character.id}
        title={form.name}
        onBeforeOpen={form.handleSave}
      />
      <EntityHistoryButton table="characters" id={character.id} name={form.name} />
      {/* 导出走**全局导出中心**（海报页签落在这一条上），这里只传身份 */}
      <EntityExportButton kind="character" id={character.id} onBeforeOpen={form.handleSave} />
      <button
        onClick={form.handleSave}
        disabled={form.saving || !form.name.trim()}
        data-save-button
        aria-label={form.saving ? '保存中' : '保存'}
        title={form.saving ? '保存中' : '保存'}
        className={BTN_PRIMARY}
      >
        <Save size={14} strokeWidth={2} />
        <span>{form.saving ? '保存中...' : '保存'}</span>
      </button>
    </>
  )

  const handleBodyReady = (editor: Editor) => {
    onBodyEditor(editor)
    form.handleDocReady(editor)
  }

  const body = (
    <EntityDocumentBody
      entityId={character.id}
      entityType="character"
      fallbackContent={mergeBioLifeStory(character.bio, character.lifeStory)}
      onReady={handleBodyReady}
      placeholder="编写角色简介..."
      onMentionClick={onMentionClick}
      onCharacterCount={onCharacterCount}
      onWikiLinkClick={onWikiLinkClick}
      onDocChange={form.handleDocChange}
    />
  )

  return (
    <>
      {actionsHost ? createPortal(headerActions, actionsHost) : null}
      {layout === 'multi' ? (
        <EditorSplitPane
          meta={
            <CharacterFrontmatter
              form={form}
              compact
              onNavigateToCharacter={onNavigateToCharacter}
              onNavigateToCountry={onNavigateToCountry}
              onNavigateToWorld={onNavigateToWorld}
            />
          }
        >
          <EditorBodyPane editor={bodyEditor} showToolbar={false}>
            {body}
          </EditorBodyPane>
        </EditorSplitPane>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="h-12 shrink-0" aria-hidden />
          <div className="mx-auto w-full max-w-3xl px-4 py-3 md:px-8 md:py-6">
            <CharacterFrontmatter
              form={form}
              compact={false}
              onNavigateToCharacter={onNavigateToCharacter}
              onNavigateToCountry={onNavigateToCountry}
              onNavigateToWorld={onNavigateToWorld}
              body={body}
            />
          </div>
        </div>
      )}
    </>
  )
}

function mergeBioLifeStory(bio: string, lifeStory: string): LegacyBodySections | undefined {
  return legacyBodySections([{ content: bio }, { heading: '人物生平', content: lifeStory }])
}
