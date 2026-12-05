import type { BrowserWindow } from "electron"

/** Match the native side borders when a custom Windows caption covers the top one. */
export function trackWindowTopEdge(win: BrowserWindow): void {
  function report(): void {
    const show = !win.isMaximized() && !win.isFullScreen() && win.getContentBounds().y === win.getBounds().y
    win.webContents.send("window:top-edge", show)
  }

  win.webContents.on("dom-ready", report)
  win.on("maximize", report)
  win.on("unmaximize", report)
  win.on("enter-full-screen", report)
  win.on("leave-full-screen", report)
}
