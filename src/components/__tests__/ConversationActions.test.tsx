import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { AgentAccountPicker } from "../AgentAccountPicker"
import { ConversationActions } from "../ConversationActions"
import { useConnectionSwitch } from "@/hooks/useConnectionSwitch"
import type { ConversationState } from "@/lib/conversationState"

const mocks = vi.hoisted(() => ({ send: vi.fn(), navigate: vi.fn(), state: null as ConversationState | null }))
vi.mock("@/lib/conversationState", () => {
  const owner = { subscribe: () => () => {}, snapshot: () => mocks.state! }
  return { conversationStateFor: () => owner, postConversationTransition: mocks.send }
})
vi.mock("@/lib/agents/providerAccounts", async actual => ({
  ...await actual<typeof import("@/lib/agents/providerAccounts")>(),
  useProviderAccounts: () => ({ listing: { instances: [
    { agent: "codex", id: "personal", label: "Personal" },
    { agent: "codex", id: "second", label: "Second" },
    { agent: "codex", id: "work", label: "API", provider: "qcode" },
  ] } }),
}))
vi.mock("@/hooks/useModelCapabilities", () => ({
  useModelCapabilities: () => ({ imageInput: true, normalizeEffort: (effort: string) => effort }),
}))

beforeEach(() => {
  mocks.send.mockReset()
  mocks.navigate.mockReset()
  mocks.state = {
    conversation: { id: "conversation", revision: 3, createdAt: 1, updatedAt: 1, binding: { hostId: "local", agent: "codex", instanceId: "default", sessionId: "source" } },
    commands: [], freshness: "current",
  }
})

function setup() {
  const hook = renderHook((id: string) => useConnectionSwitch(id, "codex", "default", mocks.navigate), { initialProps: "source" })
  act(() => hook.result.current.select("codex", "work", "QCode"))
  return hook
}

describe("switching from the composer", () => {
  it.each(["default", "personal"])("immediately reopens the same thread from %s without a prompt", async source => {
    const { result } = renderHook(() => useConnectionSwitch("source", "codex", source, mocks.navigate))
    mocks.send.mockResolvedValue({ sessionId: "destination", dirName: "project", fileName: "same.jsonl" })
    const user = userEvent.setup()
    render(<AgentAccountPicker kind="codex" instanceId={source} isNewSession={false}
      picker={{ ...result.current.picker, open: true }} onChange={result.current.select} />)
    await user.click(await screen.findByRole("radio", { name: /Second/ }))
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({
      sessionId: "source", mode: "switch-account", expectedRevision: 3, agent: "codex", instanceId: "second", commandId: expect.any(String),
    })
    expect(mocks.navigate).toHaveBeenCalledWith("project", "same.jsonl", "destination")
    expect(result.current.target).toBeNull()
  })

  it("keeps configured API connections on the explicit text continuation path", async () => {
    const { result } = renderHook(() => useConnectionSwitch("source", "codex", "personal", mocks.navigate))
    render(<AgentAccountPicker kind="codex" instanceId="personal" isNewSession={false}
      picker={{ ...result.current.picker, open: true }} onChange={result.current.select} />)
    await userEvent.setup().click(await screen.findByRole("radio", { name: /QCode/ }))
    expect(mocks.send).not.toHaveBeenCalled()
    expect(result.current.target?.instanceId).toBe("work")
  })

  it("ignores duplicate account clicks and late responses after leaving the chat", async () => {
    const { result, rerender } = setup()
    let finish!: () => void
    mocks.send.mockReturnValue(new Promise(resolve => { finish = () => resolve({ dirName: "d", fileName: "f", sessionId: "next" }) }))
    let pending!: Promise<void>
    act(() => {
      const picker = result.current.picker.nativeAccount!
      pending = picker.switchAccount("second", "Second")
      void picker.switchAccount("third", "Third")
    })
    await act(async () => { await Promise.resolve() })
    expect(mocks.send).toHaveBeenCalledOnce()
    rerender("another")
    await act(async () => { finish(); await pending })
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("never downgrades a failed native switch to a new session", async () => {
    const { result } = setup()
    mocks.send.mockRejectedValue(new Error("Thread busy"))
    await act(async () => { await result.current.picker.nativeAccount!.switchAccount("second", "Second") })
    expect(result.current.error).toBe("Thread busy")
    expect(result.current.target).toBeNull()
    expect(await result.current.send("Continue")).toBe(false)
    expect(mocks.send).toHaveBeenCalledOnce()
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("only sends on submit and opens the destination with the chosen account, model and effort", async () => {
    const { result } = setup()
    act(() => result.current.setModel("gemini"))
    act(() => result.current.setEffort("high"))
    expect(mocks.send).not.toHaveBeenCalled()
    mocks.send.mockResolvedValue({ dirName: "project", fileName: "next.jsonl", sessionId: "next" })
    const images = [{ mediaType: "image/png", data: "eA==" }]
    await act(async () => { expect(await result.current.send("Check", images)).toBe(true) })
    expect(mocks.send).toHaveBeenCalledWith({
      sessionId: "source", mode: "continue", expectedRevision: 3, agent: "codex", instanceId: "work",
      model: "gemini", effort: "high", message: "Check", images, commandId: expect.any(String),
    })
    expect(mocks.navigate).toHaveBeenCalledWith("project", "next.jsonl", "next")
    expect(result.current.target).toBeNull()
  })

  it("preserves the selection and reuses the same receipt only for the same retry", async () => {
    const { result } = setup()
    mocks.send.mockRejectedValue(new Error("Offline"))
    for (const text of ["One", "One", "Two"]) await act(async () => { expect(await result.current.send(text)).toBe(false) })
    expect(mocks.send.mock.calls[0][0].commandId).toBe(mocks.send.mock.calls[1][0].commandId)
    expect(mocks.send.mock.calls[1][0].commandId).not.toBe(mocks.send.mock.calls[2][0].commandId)
    expect(result.current.error).toBe("Offline")
    expect(result.current.target?.instanceId).toBe("work")
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("cancels by picking the source, or by cancelling explicitly", () => {
    const { result } = setup()
    act(() => result.current.select("codex", "default", "Personal"))
    expect(result.current.target).toBeNull()
    act(() => result.current.select("claude", "default", "Claude"))
    act(() => result.current.cancel())
    expect(result.current.target).toBeNull()
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it("ignores double submit and never navigates away from a different chat", async () => {
    const { result, rerender } = setup()
    let finish!: () => void
    mocks.send.mockReturnValue(new Promise(resolve => { finish = () => resolve({ dirName: "new", fileName: "a", sessionId: "next" }) }))
    let sent!: Promise<boolean>
    act(() => { sent = result.current.send("Check") })
    await act(async () => { expect(await result.current.send("Check")).toBe(false) })
    expect(mocks.send).toHaveBeenCalledOnce()
    rerender("another")
    await act(async () => { finish(); expect(await sent).toBe(true) })
    expect(result.current.target).toBeNull()
    expect(result.current.busy).toBe(false)
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it("holds the draft if a previous operation is unresolved or the session is stale", async () => {
    const { result } = setup()
    mocks.state!.pendingTransition = { id: "pending" }
    await act(async () => { expect(await result.current.send("Next")).toBe(false) })
    mocks.state!.pendingTransition = null
    mocks.state!.freshness = "stale"
    await act(async () => { expect(await result.current.send("Next")).toBe(false) })
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it("offers a route back and resolves an interrupted switch without starting another turn", async () => {
    mocks.state!.previousAddress = { dirName: "previous", fileName: "b" }
    mocks.state!.pendingTransition = { id: "receipt", sessionId: "next" }
    mocks.send.mockResolvedValue({ dirName: "current", fileName: "a", sessionId: "next" })
    const view = render(<ConversationActions sessionId="source" onOpen={mocks.navigate} switching />)
    expect(screen.queryByRole("button", { name: "Attach recovered session" })).toBeNull()
    view.rerender(<ConversationActions sessionId="source" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Previous chat" }))
    expect(mocks.navigate).toHaveBeenCalledWith("previous", "b")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Attach recovered session" })) })
    expect(mocks.send).toHaveBeenCalledWith({ action: "resolve", sessionId: "source", targetSessionId: "next", commandId: "receipt", confirmNotCreated: false })
    expect(mocks.navigate).toHaveBeenLastCalledWith("current", "a")
  })
})
