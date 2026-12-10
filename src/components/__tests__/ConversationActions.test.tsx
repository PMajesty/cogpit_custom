import { startTransition, useState, type ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ConversationActions } from "../ConversationActions"
import type { ConversationState } from "@/lib/conversationState"

const animationsDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "getAnimations")
const mocks = vi.hoisted(() => ({ events: [] as string[], navigationPopups: [] as boolean[], fetch: vi.fn(), navigate: vi.fn(), state: null as ConversationState | null }))
vi.mock("@/lib/auth", () => ({ authFetch: mocks.fetch }))
vi.mock("@/lib/conversationState", () => {
  const state: ConversationState = {
    conversation: { id: "conversation", revision: 1, createdAt: 1, updatedAt: 1, binding: { hostId: "local", agent: "acp", instanceId: "account", sessionId: "source", cwd: "/workspace", filePath: "/workspace/source.jsonl", nativeSessionId: "native" } },
    commands: [], freshness: "current",
  }
  mocks.state = state
  const owner = { subscribe: () => () => {}, snapshot: () => mocks.state! }
  return { conversationStateFor: () => owner }
})
vi.mock("@/components/ui/dialog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/dialog")>()
  return { ...actual, Dialog: (props: ComponentProps<typeof actual.Dialog>) => <actual.Dialog {...props} onOpenChangeComplete={(open) => {
    mocks.events.push(open ? "opened" : "closed")
    props.onOpenChangeComplete?.(open)
  }} /> }
})

function HandoffActions(props: Omit<ComponentProps<typeof ConversationActions>, "open" | "onOpenChange">) {
  const [open, setOpen] = useState(false)
  return <><button onClick={() => setOpen(true)}>Open provider handoff</button><ConversationActions {...props} open={open} onOpenChange={setOpen} /></>
}

beforeEach(() => {
  localStorage.clear()
  mocks.events.length = 0
  mocks.navigationPopups.length = 0
  mocks.navigate.mockReset()
  mocks.state!.pendingTransition = null
  mocks.fetch.mockReset().mockImplementation(async (url: string) => ({ ok: true, json: async () => url === "/api/provider-instances" ? { instances: [] } : { dirName: "target", fileName: "target.jsonl" } }))
})

afterEach(() => {
  if (animationsDescriptor) Object.defineProperty(HTMLElement.prototype, "getAnimations", animationsDescriptor)
  else Reflect.deleteProperty(HTMLElement.prototype, "getAnimations")
})

async function preparePackage() {
  const input = await screen.findByRole("textbox", { name: "Package to send" })
  fireEvent.change(input, { target: { value: "Goal: add a test. Next: run the suite." } })
  return screen.findByRole("button", { name: /^Transfer to / })
}

describe("conversation handoff navigation", () => {
  it("preselects the account from the meter and waits for confirmation to start", async () => {
    const originalFetch = mocks.fetch.getMockImplementation()!
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => url === "/api/provider-instances"
      ? Promise.resolve(Response.json({ instances: [{ id: "work", agent: "codex", label: "Work" }] }))
      : originalFetch(url, init))
    render(<HandoffActions sessionId="source" initialTarget="work" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Open provider handoff" }))
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Destination connection" })).toHaveTextContent("Work"))
    expect(mocks.fetch.mock.calls.some(([url]) => url === "/api/conversation-transition")).toBe(false)
    expect(localStorage.getItem("cogpit-preferred-agent-account:codex")).toBeNull()
    fireEvent.click(await preparePackage())
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce())
    const request = mocks.fetch.mock.calls.find(([url]) => url === "/api/conversation-transition")
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ agent: "codex", instanceId: "work", mode: "handoff", message: "Goal: add a test. Next: run the suite." })
    expect(localStorage.getItem("cogpit-preferred-agent-account:codex")).toBeNull()
  })

  it("keeps the previous preference when a handoff fails", async () => {
    localStorage.setItem("cogpit-preferred-agent-account:codex", "work")
    const originalFetch = mocks.fetch.getMockImplementation()!
    mocks.fetch.mockImplementation((url: string, init?: RequestInit) => url === "/api/conversation-transition"
      ? Promise.resolve(Response.json({ error: "Could not switch" }, { status: 409 }))
      : originalFetch(url, init))
    render(<HandoffActions sessionId="source" initialTarget="codex" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Open provider handoff" }))
    fireEvent.click(await preparePackage())
    expect(await screen.findByText("Could not switch")).toBeInTheDocument()
    expect(localStorage.getItem("cogpit-preferred-agent-account:codex")).toBe("work")
  })

  it.each([false, true])("finishes closing the dialog before navigating and replacing its session (browser animations: %s)", async (browserAnimations) => {
    if (browserAnimations) {
      Object.defineProperty(HTMLElement.prototype, "getAnimations", { configurable: true, value: () => [] })
    }
    function Host() {
      const [sessionId, setSessionId] = useState("source")
      return <HandoffActions key={sessionId} sessionId={sessionId} initialTarget="codex" onOpen={async (dirName, fileName) => {
        mocks.events.push("navigate")
        mocks.navigationPopups.push(Boolean(document.querySelector('[data-slot="dialog-content"]')))
        mocks.navigate(dirName, fileName)
        await Promise.resolve()
        startTransition(() => setSessionId("target"))
      }} />
    }
    render(<Host />)
    expect(mocks.fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Open provider handoff" }))
    mocks.events.length = 0
    fireEvent.click(await preparePackage())
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce())
    expect(mocks.events.indexOf("closed")).toBeLessThan(mocks.events.indexOf("navigate"))
    expect(mocks.navigate).toHaveBeenCalledWith("target", "target.jsonl")
    expect(mocks.navigationPopups).toEqual([false])
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(screen.getAllByRole("button", { name: "Open provider handoff" })).toHaveLength(1)
  })

  it("does not navigate or create a session when the user closes the dialog", async () => {
    render(<HandoffActions sessionId="source" initialTarget="codex" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Open provider handoff" }))
    fireEvent.click(await screen.findByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.fetch.mock.calls.some(([url]) => url === "/api/conversation-transition")).toBe(false)
  })

  it("navigates once if the dialog closes before the handoff response arrives", async () => {
    const originalFetch = mocks.fetch.getMockImplementation()!
    let completeRequest!: () => void
    mocks.fetch.mockImplementation((url: string) => url === "/api/conversation-transition" ? new Promise((resolve) => {
      completeRequest = () => resolve({ ok: true, json: async () => ({ dirName: "target", fileName: "target.jsonl" }) })
    }) : originalFetch(url))
    render(<HandoffActions sessionId="source" initialTarget="codex" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Open provider handoff" }))
    fireEvent.click(await preparePackage())
    await waitFor(() => expect(completeRequest).toBeTypeOf("function"))
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    completeRequest()
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce())
    expect(mocks.navigate).toHaveBeenCalledWith("target", "target.jsonl")
  })

  it.each([false, true])("does not navigate from an old owner after switching sessions (replace: %s)", async (replace) => {
    const originalFetch = mocks.fetch.getMockImplementation()!
    let completeRequest!: () => void
    mocks.fetch.mockImplementation((url: string) => url === "/api/conversation-transition" ? new Promise((resolve) => {
      completeRequest = () => resolve({ ok: true, json: async () => ({ dirName: "target", fileName: "target.jsonl" }) })
    }) : originalFetch(url))
    const { rerender } = render(<HandoffActions key="source" sessionId="source" initialTarget="codex" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Open provider handoff" }))
    fireEvent.click(await preparePackage())
    await waitFor(() => expect(completeRequest).toBeTypeOf("function"))
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    rerender(<HandoffActions key={replace ? "another" : "source"} sessionId="another-session" onOpen={mocks.navigate} />)
    await act(async () => completeRequest())
    expect(mocks.fetch.mock.calls.filter(([url]) => url === "/api/provider-instances")).toHaveLength(1)
    expect(mocks.navigate).not.toHaveBeenCalled()
  })

  it.each([false, true])("does not redirect from late handoff reconciliation (unmount: %s)", async (unmountOwner) => {
    mocks.state!.pendingTransition = { id: "recover-command", sessionId: "recover-native" }
    const originalFetch = mocks.fetch.getMockImplementation()!
    let completeRequest!: () => void
    mocks.fetch.mockImplementation((url: string) => url === "/api/conversation-transition" ? new Promise((resolve) => {
      completeRequest = () => resolve({ ok: true, json: async () => ({ dirName: "target", fileName: "target.jsonl" }) })
    }) : originalFetch(url))
    const { rerender, unmount } = render(<HandoffActions sessionId="source" initialTarget="codex" onOpen={mocks.navigate} />)
    fireEvent.click(screen.getByRole("button", { name: "Attach recovered session" }))
    await waitFor(() => expect(completeRequest).toBeTypeOf("function"))
    if (unmountOwner) unmount()
    else rerender(<HandoffActions sessionId="another-session" onOpen={mocks.navigate} />)
    await act(async () => completeRequest())
    expect(mocks.navigate).not.toHaveBeenCalled()
  })
})
