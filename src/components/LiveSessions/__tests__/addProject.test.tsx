import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { CodexAddProjectDialog } from "@/lib/agents/CodexAddProjectDialog"

const add = vi.hoisted(() => vi.fn())
vi.mock("@/lib/agents/useCodexSidebar", () => ({ addCodexProject: add }))
vi.mock("@/components/FolderBrowser", () => ({
  FolderBrowser: ({ onStart }: { onStart: (path: string) => void }) =>
    <button onClick={() => onStart("C:/Projects/New")}>Use this folder</button>,
}))

afterEach(() => { cleanup(); vi.clearAllMocks() })

it("keeps the picker pending until the project is saved and closes on success", async () => {
  let finish!: () => void
  add.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  const onClose = vi.fn()
  render(<CodexAddProjectDialog paths={[]} onClose={onClose} />)
  fireEvent.click(screen.getByRole("button", { name: "Use this folder" }))
  expect(add).toHaveBeenCalledWith("C:/Projects/New")
  expect(screen.getByRole("status")).toHaveTextContent("Adding project")
  expect(screen.getByRole("button", { name: "Use this folder" })).toBeDisabled()
  expect(onClose).not.toHaveBeenCalled()
  await act(async () => finish())
  expect(onClose).toHaveBeenCalledOnce()
})

it("retains the dialog after a failure and allows retry", async () => {
  add.mockRejectedValueOnce(new Error("Folder is unavailable")).mockResolvedValueOnce(undefined)
  const onClose = vi.fn()
  render(<CodexAddProjectDialog paths={[]} onClose={onClose} />)
  fireEvent.click(screen.getByRole("button", { name: "Use this folder" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("Folder is unavailable")
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Use this folder" }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(add).toHaveBeenCalledTimes(2)
})
