import type { BrowserWindow } from "electron"

/** Match the native side borders when a custom Windows caption covers the top one. */
export function trackWindowTopEdge(win: BrowserWindow): void {
  function report(windowed: boolean): void {
    const show = windowed && win.getContentBounds().y === win.getBounds().y
    win.webContents.send("window:top-edge", show)
  }

  win.webContents.on("dom-ready", () => report(!win.isMaximized() && !win.isFullScreen()))
  // On Windows the getters can still describe the previous state inside its transition event.
  win.on("maximize", () => report(false))
  win.on("unmaximize", () => report(!win.isFullScreen()))
  win.on("enter-full-screen", () => report(false))
  win.on("leave-full-screen", () => report(!win.isMaximized()))
}
