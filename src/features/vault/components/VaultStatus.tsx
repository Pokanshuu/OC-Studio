'use client'

import { CheckCircle, CircleAlert, FolderOpen, Loader2 } from 'lucide-react'

import { useVault } from '@/lib/vault/vault-provider'
import { useSaveStatus } from '@/components/layout/SaveStatusContext'

/**
 * 状态栏左侧的指示：当前笔记库文件夹 + 保存状态。
 * 点开就是扫描报告 —— 磁盘上发生了什么，这里是最自然的入口。
 *
 * 口径（2026-11-29，issue #15）：**「已同步」必须是草稿和落盘队列都干净**。
 * 以前只看 `pending === 0`：词条正文还在 1s 防抖里、或某条写失败停在 `failedKeys`
 * 时，左下角照样显示「已同步」，右边却写着「未保存」。
 */
export function VaultStatus() {
  const { supported, status, name, writeStatus, showReport } = useVault()
  const { status: draftStatus } = useSaveStatus()

  if (!supported || status !== 'ready' || name === null) return null

  const draftBusy = draftStatus === 'saving'
  const draftDirty = draftStatus === 'dirty'
  const busy = writeStatus.flushing || draftBusy
  const pending = writeStatus.pending
  // `failedKeys` 是「已尝试过、等用户重试」的条目；只读 lastError 会漏掉它
  const failed = writeStatus.lastError !== null || writeStatus.failed > 0

  const Icon = failed ? CircleAlert : busy || draftDirty || pending > 0 ? Loader2 : CheckCircle
  // 颜色一律继承按钮（悬停时跟着一起变深），轻重只靠透明度表达 —— 写死 text-ink-faint 会让图标悬停时纹丝不动
  const iconClass = failed ? 'text-warning' : busy || draftDirty || pending > 0 ? 'animate-spin opacity-70' : 'opacity-60'
  const label = failed
    ? writeStatus.failed > 0
      ? `保存异常（${writeStatus.failed}）`
      : '保存异常'
    : busy
      ? '保存中…'
      : draftDirty
        ? '未保存'
        : pending > 0
          ? `待保存 ${pending}`
          : '已同步'
  const title = failed
    ? writeStatus.lastError ?? `${writeStatus.failed} 项改动没能写入，点开重试`
    : '笔记库概览'

  return (
    <button
      type="button"
      onClick={showReport}
      title={title}
      className="flex min-w-0 items-center gap-1.5 text-micro text-ink-faint transition-colors hover:text-ink"
    >
      <FolderOpen size={12} strokeWidth={2} className="shrink-0" />
      <span className="max-w-[16ch] truncate">{name}</span>
      <span className="opacity-60">·</span>
      <Icon size={12} strokeWidth={2} className={`shrink-0 ${iconClass}`} />
      <span className="shrink-0">{label}</span>
    </button>
  )
}
