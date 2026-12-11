// @vitest-environment node
import { EventEmitter } from "node:events"
import { beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  ready: vi.fn(), windowLoad: vi.fn(async () => {}), show: vi.fn(), quit: vi.fn(), relaunch: vi.fn(),
  fork: vi.fn(), on: vi.fn(), record: vi.fn(),
}))
vi.mock("electron", () => ({
  app: { setAppUserModelId() {}, setToastActivatorCLSID() {}, requestSingleInstanceLock: () => true, whenReady: mocks.ready, once: vi.fn(), on: mocks.on, quit: mocks.quit, relaunch: mocks.relaunch, getPath: () => "" },
  BrowserWindow: class { on() {} setAppDetails() {} isDestroyed() { return false } loadURL = mocks.windowLoad },
  Menu: { setApplicationMenu() {}, buildFromTemplate() {} }, ipcMain: { handle() {}, on() {} },
  dialog: { showMessageBox: mocks.show }, utilityProcess: { fork: mocks.fork },
}))
vi.mock("../notifications", () => ({ ATTENTION_WINDOW_EVENTS: [], handleWorkerNotification() {}, registerWindowsToastClicks: () => () => {}, startAttentionReporting: () => () => {} }))
vi.mock("../windowsToastRelay", () => ({ watchToastClicks: () => () => {} }))
vi.mock("../shellPath", () => ({ loginShellPath: async () => null }))
vi.mock("../startupLog", () => ({ recordServerEvent: mocks.record, openStartupLog: () => ({ close() {}, write() {} }) }))
vi.mock("../navigationPolicy", () => ({ installNavigationPolicy() {} }))
vi.mock("../windowFrame", () => ({ trackWindowTopEdge() {} }))
vi.mock("../updater", () => ({ initUpdater() {} }))

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); mocks.ready.mockResolvedValue(undefined) })

it.each(["restart", "dismiss", "normal quit"])("handles a ready worker exit with %s", async (action) => {
  const worker = Object.assign(new EventEmitter(), { postMessage: vi.fn(), kill: vi.fn() })
  mocks.fork.mockReturnValue(worker)
  mocks.show.mockResolvedValue({ response: action === "restart" ? 0 : 1 })
  await import("../main")
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled())
  worker.emit("message", { type: "ready", port: 43210 })
  await vi.waitFor(() => expect(mocks.windowLoad).toHaveBeenCalledWith("http://127.0.0.1:43210"))
  if (action === "normal quit") mocks.on.mock.calls.find(([event]) => event === "before-quit")![1]()
  worker.emit("exit", 0)
  await Promise.resolve()
  expect(mocks.show).toHaveBeenCalledTimes(action === "normal quit" ? 0 : 1)
  expect(mocks.relaunch).toHaveBeenCalledTimes(action === "restart" ? 1 : 0)
  expect(mocks.quit).toHaveBeenCalledTimes(action === "restart" ? 1 : 0)
})
