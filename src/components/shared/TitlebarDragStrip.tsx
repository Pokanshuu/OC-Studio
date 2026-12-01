/**
 * 全屏浮层顶部的窗口拖拽条（只在 macOS 生效）。
 *
 * 窗口是「自绘标题栏」：Windows 用 `decorations: false`，macOS 用
 * `titleBarStyle: Overlay`。窗口能被拖动，全靠顶栏那枚 `data-tauri-drag-region`
 * （见 `MenuBar`）。而全屏浮层是 `fixed inset-0`，会把顶栏整个盖住 ——
 * 导出中心 / 模板编排 / 裁剪 / 看图这些界面里，窗口就拖不动了。
 *
 * 这条透明条补回拖拽能力：位置正好落在浮层给自己留的
 * `pt-[var(--oc-titlebar-h)]` 空白里（macOS 为 32px，容纳原生红绿灯），
 * 所以不会挡住任何可点内容；红绿灯由 AppKit 画在 WebView 之上，也不受影响。
 *
 * 非 macOS 的 `--oc-titlebar-h` 是 0，CSS 直接不显示这枚元素，
 * Windows / 浏览器里的布局与行为一个字都不变。
 */
export function TitlebarDragStrip() {
  return <div data-titlebar-strip data-tauri-drag-region className="absolute inset-x-0 top-0 z-10" />
}
