// ── vault 标记文件 oc-studio.json ───────────────────────────────────────
// 放在 vault 根目录，作用和 Obsidian 的 `.obsidian/` 类似：
// 声明「这个文件夹是 OC Studio vault」，并承载项目级元信息。
//
// 对外来 vault（Obsidian 自己的）**不自动创建**：只有用户显式说
// 「新建 Vault」时才会写它。所以打开一个 Obsidian vault 不会改动它的根目录。

export const MARKER_REL_PATH = 'oc-studio.json'
export const MARKER_APP_ID = 'oc-studio'
export const MARKER_SCHEMA_VERSION = 1

/**
 * 无标记库的项目元信息落点（`.ocstudio/project.json`）。
 *
 * 外来 vault（打开本地文件夹进来的 Obsidian 库）没有根目录标记，而标记文件是
 * 世界名称 / 简介 / 封面的盘上真源 —— 以前无标记时这三项只活在 Dexie 里，
 * 切库回来就被扫描的文件夹名回落覆盖（用户实测：改了世界名称，切别的库再切
 * 回来就变回去了）。现在无标记库把这三项写进内部目录，根目录保持干净；
 * **有标记的库不读也不写这个文件，标记仍是唯一真源**。
 */
export const PROJECT_META_REL_PATH = '.ocstudio/project.json'

export interface VaultMarker {
  app: string
  schemaVersion: number
  project: {
    worldName: string
    tagline: string
    cover: string
  }
}

export function buildMarkerContent(
  worldName: string,
  tagline = '',
  cover = '',
): string {
  const marker: VaultMarker = {
    app: MARKER_APP_ID,
    schemaVersion: MARKER_SCHEMA_VERSION,
    project: { worldName, tagline, cover },
  }
  return `${JSON.stringify(marker, null, 2)}\n`
}

export interface ProjectMetaFileData {
  worldName?: string
  tagline?: string
  cover?: string
}

/**
 * 宽松解析项目三件套（标记文件与 `.ocstudio/project.json` 同形共用）：
 * 优先读 `project.*`，回落到旧的顶层字段写法；坏 JSON / 非对象返回 `null`；
 * 空串与纯空白视作「没有这个值」（`undefined`）。
 */
export function parseProjectMetaContent(content: string | null): ProjectMetaFileData | null {
  if (content === null) return null
  try {
    const parsed: unknown = JSON.parse(content)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const record = parsed as Record<string, unknown>
    const project = (record.project ?? {}) as Record<string, unknown>
    return {
      worldName: strOf(project.worldName) ?? strOf(record.worldName),
      tagline: strOf(project.tagline) ?? strOf(record.tagline),
      cover: strOf(project.cover) ?? strOf(record.cover),
    }
  } catch {
    return null
  }
}

function strOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}
