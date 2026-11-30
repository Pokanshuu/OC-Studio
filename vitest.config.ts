import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * 单测只跑纯函数：不起 Next、不连 Dexie、不读磁盘。
 *
 * 环境用 happy-dom 而不是 jsdom —— 后面要测粘贴清洗、`DOMParser` 这类
 * 浏览器 API 时不用再换配置；纯函数测试不受影响。
 *
 * agent 插件的测试从 Simple-Agent 回移（2026-12），include 里加了一条；
 * 组件测试需要 DOM，直接复用全局 happy-dom，不加 environmentMatchGlobs。
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts', 'src/plugins/agent/**/*.test.{ts,tsx}'],
    reporters: 'dot',
  },
})
