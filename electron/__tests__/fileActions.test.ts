import { beforeEach, expect, it, vi } from "vitest"
import type { BrowserWindow, MenuItemConstructorOptions } from "electron"
import { normalize } from "node:path"

const mocks = vi.hoisted(() => ({
  build: vi.fn(), popup: vi.fn(), copy: vi.fn(), open: vi.fn(), error: vi.fn(),
}))
vi.mock("electron", () => ({
  Menu: { buildFromTemplate: mocks.build }, shell: { openPath: mocks.open },
  clipboard: { writeText: mocks.copy }, dialog: { showErrorBox: mocks.error },
}))
import { showFileActions } from "../fileActions"
const win = {} as BrowserWindow

beforeEach(() => {
  vi.clearAllMocks()
  mocks.build.mockReturnValue({ popup: mocks.popup })
})

it("copies the native path and opens its association only on menu selection", async () => {
  const path = "/work/Отчёт #2 & итог.pdf"
  showFileActions(win, path)
  expect(mocks.popup).toHaveBeenCalledWith({ window: win })
  expect(mocks.open).not.toHaveBeenCalled()
  const items = mocks.build.mock.calls[0][0] as MenuItemConstructorOptions[]
  const click = (label: string) => (items.find(item => item.label === label)?.click as () => unknown)()
  click("Копировать путь")
  expect(mocks.copy).toHaveBeenCalledWith(normalize(path))
  mocks.open.mockResolvedValue("File missing")
  await click("Открыть в приложении по умолчанию")
  expect(mocks.open).toHaveBeenCalledWith(normalize(path))
  expect(mocks.error).toHaveBeenCalledWith("Не удалось открыть файл", expect.stringContaining("File missing"))
})

it("ignores relative paths, control characters and web addresses", () => {
  for (const path of ["file.txt", "/file\u0000.txt", "/file\u001f.txt", "https://example.com", null]) showFileActions(win, path)
  expect(mocks.build).not.toHaveBeenCalled()
})
