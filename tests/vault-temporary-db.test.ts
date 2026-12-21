import { expect, test } from 'vitest'
import { beginTemporaryDb, db } from '@/lib/db'
import { createVaultSession, setVaultSession } from '@/lib/vault/vault-session'
import { currentStatus, installVaultPersist, resetVaultWriteState } from '@/lib/vault/vault-persist'

test('跳过旧库后，临时数据库仍能读写且编辑进入文件保存队列', async () => {
  const original = db
  installVaultPersist()
  const rollback = await beginTemporaryDb()
  try {
    installVaultPersist()
    setVaultSession(createVaultSession('/mem-vault'))
    const id = await db.tags.add({ name: '测试', color: 'red', category: '测试' })
    expect((await db.tags.get(id))?.name).toBe('测试')
    expect(currentStatus().pending).toBeGreaterThan(0)
  } finally {
    resetVaultWriteState()
    setVaultSession(null)
    rollback()
  }
  expect(db).toBe(original)
})
