import { act, fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { TerminalOutput } from "../TerminalOutput"

const mocks = vi.hoisted(() => ({
  copy: vi.fn(async (_text: string) => true),
  selection: "",
  selectionChanged: () => {},
  shortcut: (_event: KeyboardEvent) => true,
}))

vi.mock("@/lib/utils", async (original) => ({ ...await original<typeof import("@/lib/utils")>(), copyToClipboard: mocks.copy }))

vi.mock("@/contexts/PtyContext", () => ({
  usePty: () => ({ resize: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(), send: vi.fn(), writeInput: vi.fn() }),
}))

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    loadAddon() {}
    open() {}
    dispose() {}
    onData() { return { dispose() {} } }
    onSelectionChange(changed: () => void) {
      mocks.selectionChanged = changed
      return { dispose() {} }
    }
    attachCustomKeyEventHandler(handler: typeof mocks.shortcut) { mocks.shortcut = handler }
    getSelection() { return mocks.selection }
    hasSelection() { return Boolean(mocks.selection) }
  },
}))

it("copies terminal selections and leaves Ctrl+C available for interrupts", async () => {
  render(<TerminalOutput processId="terminal" />)
  const chord = (shiftKey = false) => new KeyboardEvent("keydown", {
    key: shiftKey ? "C" : "c", ctrlKey: true, shiftKey, cancelable: true,
  })
  expect(mocks.shortcut(chord())).toBe(true)
  act(() => { mocks.selection = "selected terminal text"; mocks.selectionChanged() })
  fireEvent.click(screen.getByRole("button", { name: "Copy selection" }))
  expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument()
  expect(mocks.copy).toHaveBeenCalledWith("selected terminal text")

  await act(async () => {
    for (const event of [chord(), chord(true)]) {
      expect(mocks.shortcut(event)).toBe(false)
      expect(event.defaultPrevented).toBe(true)
    }
  })
  expect(mocks.copy).toHaveBeenCalledTimes(3)
})
