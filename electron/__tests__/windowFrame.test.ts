import { EventEmitter } from "node:events"
import type { BrowserWindow } from "electron"
import { expect, it, vi } from "vitest"
import { trackWindowTopEdge } from "../windowFrame.ts"

it("adds just the missing restored border, including after reload and fullscreen transitions", () => {
  const contents = Object.assign(new EventEmitter(), { send: vi.fn() })
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isMaximized: vi.fn(() => false),
    isFullScreen: vi.fn(() => false),
    getBounds: () => ({ y: 120 }),
    getContentBounds: vi.fn(() => ({ y: 120 })),
  })
  trackWindowTopEdge(win as unknown as BrowserWindow)

  contents.emit("dom-ready")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", true)
  win.emit("maximize")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", false)
  win.isMaximized.mockReturnValue(true)
  win.emit("unmaximize")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", true)
  win.isMaximized.mockReturnValue(false)
  win.emit("enter-full-screen")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", false)
  win.isFullScreen.mockReturnValue(true)
  win.emit("leave-full-screen")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", true)
  win.isMaximized.mockReturnValue(true)
  win.emit("leave-full-screen")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", false)
  win.isMaximized.mockReturnValue(false)
  win.isFullScreen.mockReturnValue(false)
  win.getContentBounds.mockReturnValue({ y: 121 })
  contents.emit("dom-ready")
  expect(contents.send).toHaveBeenLastCalledWith("window:top-edge", false)
})
